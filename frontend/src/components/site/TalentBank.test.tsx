import { describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TalentBank from "./TalentBank";
import WorkerForm from "./WorkerForm";
import type { Worker } from "@/types";

describe("qualification controls", () => {
  it("shows one compact candidate list with qualification editing and pagination", () => {
    const queryClient = new QueryClient();
    const worker: Worker = { id: "example", full_name: "Example Candidate", mobile: "9876543210", current_location: "Mysuru", skill_category: "Skilled", skills: "Machine operation and assembly", gender: "Female", education: "ITI - Fitter", source: "Talent Bank", status: "Available", created_at: "2026-10-18" };
    queryClient.setQueryData(["admin-talents", "test", "full-list"], [
      worker,
      ...Array.from({ length: 6 }, (_, index) => ({
        ...worker, id: String(index + 2), full_name: `Candidate number ${index + 2}`, gender: "Male",
      })),
    ]);
    const html = renderToStaticMarkup(<QueryClientProvider client={queryClient}><TalentBank pin="test" /></QueryClientProvider>);
    expect(html).toMatch(/data-testid="talent-qualification-example">ITI - Fitter<\/p>/);
    expect(html).toContain('aria-label="Edit qualification for Example Candidate"');
    expect(html).toContain('id="talent-qualification-filter"');
    expect(html).toContain('id="talent-search"');
    expect(html).not.toContain('aria-label="Filter by gender"');
    expect(html).not.toContain(">Gender</th>");
    expect(html).not.toContain(">Men</button>");
    expect(html).not.toContain(">Women</button>");
    expect(html).toContain('data-testid="talent-skill-preview"');
    expect(html).toContain('id="talent-add-panel" hidden=""');
    expect(html).toContain('id="talent-import-panel" hidden=""');
    expect(html).toContain("Candidate number 6");
    expect(html).not.toContain("Candidate number 7");
    expect(html).toContain("Page 1 of 2");
  });
  it("keeps qualification available inside optional details", () => {
    const queryClient = new QueryClient();
    const html = renderToStaticMarkup(<QueryClientProvider client={queryClient}><MemoryRouter><WorkerForm /></MemoryRouter></QueryClientProvider>);
    const qualification = html.indexOf('id="worker-education"');
    expect(qualification).toBeGreaterThan(0);
    expect(html).toContain("worker-optional-details");
    expect(qualification).toBeGreaterThan(html.indexOf("worker-optional-details"));
    expect(qualification).toBeLessThan(html.indexOf("</details>"));
    expect(html).toContain('for="worker-education"');
  });
});
