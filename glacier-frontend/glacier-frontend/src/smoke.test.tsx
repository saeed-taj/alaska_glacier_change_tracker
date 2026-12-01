import { expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

it("mock mode: pick, compute and watch a job finish", async () => {
  vi.stubEnv("VITE_MOCK", "1");
  const { default: App } = await import("./App");
  const { container } = render(<App />);

  await waitFor(() => expect(container.querySelector("h2")?.textContent).toBe("2013"), { timeout: 5000 });
  await waitFor(() => expect(container.querySelector("svg.outline path")).toBeTruthy());
  expect(container.querySelector("svg.chart polyline")).toBeTruthy();
  expect(screen.getByText("Predicted area")).toBeTruthy();
  expect(screen.getByText("Agreement with RGI")).toBeTruthy();
  expect(container.querySelectorAll(".strip button").length).toBe(new Date().getFullYear() - 2003 + 1);

  fireEvent.click(screen.getByTitle("2007: ready"));                       // a year with a quality flag
  await waitFor(() => expect(screen.getByText(/Built from a single scene/)).toBeTruthy());

  fireEvent.click(screen.getByTitle("2015: not processed"));
  await waitFor(() => expect(screen.getByText("Compute 2015")).toBeTruthy());
  fireEvent.click(screen.getByText("Compute 2015"));
  await waitFor(() => expect(screen.getByText("Processing 2015…")).toBeTruthy());
  await waitFor(() => expect(container.querySelector("svg.outline path")).toBeTruthy(), { timeout: 20000 });
  expect(screen.getByText("Results")).toBeTruthy();
  expect(location.search).toBe("?glacier=gulkana&year=2015");
  cleanup();
});
