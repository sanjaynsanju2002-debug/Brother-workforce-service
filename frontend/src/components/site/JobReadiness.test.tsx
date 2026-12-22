import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { JobSearchVerification } from "./JobReadiness";
import type { JobCreate } from "@/types";

const job: JobCreate = {
  title: "Assembler", location: "Mysore", skill_category: "General Worker", openings: 20,
  salary: "16000", salary_basis: "Gross monthly", qualification: "Discuss during screening",
  description: "Assemble components, follow work instructions and inspect completed items. ".repeat(3),
  description_kn: "ಬಿಡಿಭಾಗಗಳನ್ನು ಜೋಡಿಸಿ ಮತ್ತು ಗುಣಮಟ್ಟವನ್ನು ಪರಿಶೀಲಿಸಿ.",
  closing_date: "2027-12-31", shift: "General", working_hours: "8 hours/day", benefits: "Discuss during screening", employer_name: "", schema_ready: true,
};

describe("job form readiness messages", () => {
  it("explains that missing search verification details do not block publishing", () => {
    const search = renderToStaticMarkup(<JobSearchVerification job={job} onChange={() => {}} />);
    expect(search).toContain("Job search verification will be off until you add hiring company");
    expect(search).toContain("You can save and activate the job");
    const optional = renderToStaticMarkup(<JobSearchVerification job={{ ...job, schema_ready: false }} onChange={() => {}} />);
    expect(optional).not.toContain("job-search-missing");
  });
});
