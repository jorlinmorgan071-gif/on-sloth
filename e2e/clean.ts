/**
 * Console + network cleanliness: every spec attaches this and asserts at
 * the end — zero uncaught errors, zero console errors, zero failed
 * requests or 404s.
 */
import type { Page, TestInfo } from "@playwright/test";
import { expect } from "@playwright/test";

export interface Cleanliness {
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: string[];
  badResponses: string[];
}

export function attachCleanliness(page: Page): Cleanliness {
  const report: Cleanliness = {
    consoleErrors: [],
    pageErrors: [],
    failedRequests: [],
    badResponses: [],
  };

  page.on("console", (message) => {
    if (message.type() === "error") {
      report.consoleErrors.push(message.text());
    }
  });

  page.on("pageerror", (error) => {
    report.pageErrors.push(error.message);
  });

  page.on("requestfailed", (request) => {
    report.failedRequests.push(`${request.method()} ${request.url()} — ${request.failure()?.errorText}`);
  });

  page.on("response", (response) => {
    if (response.status() >= 400) {
      report.badResponses.push(`${response.status()} ${response.url()}`);
    }
  });

  return report;
}

/** Assert the app ran clean. Attach as afterEach with the report. */
export function assertClean(report: Cleanliness, testInfo: TestInfo): void {
  const failures = [
    ...report.consoleErrors.map((e) => `console.error: ${e}`),
    ...report.pageErrors.map((e) => `pageerror: ${e}`),
    ...report.failedRequests.map((e) => `requestfailed: ${e}`),
    ...report.badResponses.map((e) => `http ${e}`),
  ];
  if (failures.length > 0) {
    throw new Error(
      `${testInfo.title} was not clean:\n${failures.join("\n")}`,
    );
  }
  expect(failures).toHaveLength(0);
}
