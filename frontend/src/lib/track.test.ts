// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { trackJourney } from "./track";
import { apiPost } from "./api";
vi.mock("./api",()=>({apiPost:vi.fn(async()=>undefined)}));

it("pushes only a fixed action name and ignores repeat clicks",()=>{
  const dataLayer:unknown[]=[];
  Object.assign(window,{dataLayer});
  trackJourney("employer_saved");
  trackJourney("employer_saved");
  expect(dataLayer).toEqual([{event:"bws_employer_saved"}]);
  expect(apiPost).toHaveBeenCalledTimes(1);
  expect(apiPost).toHaveBeenCalledWith("/journey",{event:"employer_saved"});
});
