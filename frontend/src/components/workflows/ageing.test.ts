import {expect,it} from "vitest";
import {age,total} from "./ageing";
it("keeps undated invoices separate and ages only after the due date",()=>{
  const today="2026-04-01";
  expect([today,"2026-03-02","2026-03-01","2026-01-31","2026-01-30","2026-01-01","2025-12-31",null].map(d=>age(today,d))).toEqual([0,1,2,2,3,3,4,5]);
  expect(total([{amount:"100.01"},{amount:"0.99"}])).toBe("101.00");
});
