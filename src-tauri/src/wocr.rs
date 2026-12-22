//! Local image reading via the OCR engine Windows 10 already ships.
//!
//! "It cannot read images" — users without a cloud provider still deserve
//! image-to-text. Windows 10 includes a full OCR engine
//! (Windows.Media.Ocr) plus its language packs; this module runs it in
//! process, so GhostType can read screenshots and photos **offline**.
//! When it is unavailable (no OCR language pack, non-Windows, oversized
//! image) the caller falls back to the configured vision provider.

/// OCR an in-memory image (`bytes` = raw file contents) using the local
/// Windows engine. Returns the recognized text.
pub fn ocr_bytes(bytes: &[u8]) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        windows_impl::ocr_bytes(bytes)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = bytes;
        Err("Local OCR is only available on Windows.".into())
    }
}

#[cfg(target_os = "windows")]
mod windows_impl {
    use windows::core::HSTRING;
    use windows::Graphics::Imaging::{
        BitmapAlphaMode, BitmapDecoder, BitmapPixelFormat, SoftwareBitmap,
    };
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::{FileAccessMode, StorageFile};
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};

    /// Decode via a temp file — the exact pattern of the official
    /// windows-rs OCR sample (StorageFile → stream → BitmapDecoder).
    pub fn ocr_bytes(bytes: &[u8]) -> Result<String, String> {
        if bytes.is_empty() {
            return Err("The image file is empty.".into());
        }
        // COM/WinRT needs an apartment on this thread. A failure (already
        // initialized with a different mode by the runtime) is safe to ignore.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        }

        let temp = std::env::temp_dir().join(format!(
            "ghosttype-ocr-{}-{}.img",
            std::process::id(),
            now_tag()
        ));
        std::fs::write(&temp, bytes).map_err(|e| format!("OCR could not stage the image: {e}"))?;

        let result = decode_and_recognize(&temp);
        let _ = std::fs::remove_file(&temp);
        result
    }

    fn now_tag() -> u64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    fn decode_and_recognize(path: &std::path::Path) -> Result<String, String> {
        let run = || -> windows::core::Result<String> {
            let file =
                StorageFile::GetFileFromPathAsync(&HSTRING::from(path.to_string_lossy().as_str()))?
                    .get()?;
            let stream = file.OpenAsync(FileAccessMode::Read)?.get()?;
            let decoder = BitmapDecoder::CreateAsync(&stream)?.get()?;
            let bitmap = decoder.GetSoftwareBitmapAsync()?.get()?;

            // The OCR engine wants Bgra8; decoders often hand back Rgba8.
            let bitmap = if bitmap.BitmapPixelFormat()? == BitmapPixelFormat::Bgra8 {
                bitmap
            } else {
                SoftwareBitmap::ConvertWithAlpha(
                    &bitmap,
                    BitmapPixelFormat::Bgra8,
                    BitmapAlphaMode::Premultiplied,
                )?
            };

            let engine = OcrEngine::TryCreateFromUserProfileLanguages()?;
            let (w, h) = (bitmap.PixelWidth()?, bitmap.PixelHeight()?);
            if w <= 0 || h <= 0 {
                return Err(windows::core::Error::new(
                    windows::core::HRESULT(0x8000_4005u32 as i32), // E_FAIL
                    "The image has no pixels to read.",
                ));
            }
            let max = engine.MaxImageDimension()? as i32;
            if w > max || h > max {
                return Err(windows::core::Error::new(
                    windows::core::HRESULT(0x8000_4005u32 as i32),
                    "Image too large for Windows OCR.",
                ));
            }

            let result = engine.RecognizeAsync(&bitmap)?.get()?;
            Ok(result.Text()?.to_string())
        };
        run().map_err(|e| format!("local OCR failed: {e}"))
    }
}
