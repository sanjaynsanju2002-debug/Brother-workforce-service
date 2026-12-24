import { jobText, salaryText } from "@/lib/jobContent";
import { PayEnquiry, JobShare } from "@/components/site/JobListings";
import { useEffect } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Briefcase, CalendarDays, MapPin } from "lucide-react";
import Footer from "@/components/site/Footer";
import CandidateLanguageToggle from "@/components/site/CandidateLanguageToggle";
import WorkerForm from "@/components/site/WorkerForm";
import { ApiError, apiGet } from "@/lib/api";
import { trackVisit, trackJourney, watchContactActions } from "@/lib/track";
import { BRAND } from "@/lib/brand";
import { candidateCopy, useCandidateLanguage } from "@/lib/candidateLanguage";
import type { Job } from "@/types";

export default function JobDetail() {
  const [language, setLanguage] = useCandidateLanguage();
  const copy = candidateCopy[language];
  const { jobId } = useParams();
  useEffect(() => { trackVisit(window.location.pathname); trackJourney("job_view"); return watchContactActions(); }, [jobId]);
  const job = useQuery({
    queryKey: ["job-detail", jobId],
    queryFn: () => apiGet<Job>(`/jobs/${encodeURIComponent(jobId ?? "")}`),
    enabled: !!jobId,
    retry: false,
  });

  const { hash, state } = useLocation();
  const relatedScore = (item: Job) => Number(item.location === state?.location) + 2 * Number(item.skill_category === state?.category);
  useEffect(() => {
    if (job.data?.id && hash === "#apply") document.getElementById("apply")?.scrollIntoView({ behavior: "instant" });
  }, [job.data?.id, hash]);

  const closed = job.error instanceof ApiError && job.error.status === 404;
  const alternatives = useQuery({
    queryKey: ["jobs"], queryFn: () => apiGet<Job[]>("/jobs"), enabled: closed,
  });

  const suggestions = closed && alternatives.isSuccess
    ? alternatives.data.filter(item => item.id !== jobId).sort((a, b) => relatedScore(b) - relatedScore(a)).slice(0, 3)
    : [];

  useEffect(() => {
    const previous = document.title;
    const title = job.data ? `${job.data.title} in ${job.data.location} | ${BRAND.name}` : `Job Opening | ${BRAND.name}`;
    const description = job.data
      ? ((job.data.description || `${job.data.title} opening in ${job.data.location}. See role details and apply directly with ${BRAND.name}.`).replace(/\s+/g, " ").trim().slice(0, 160))
      : "";
    const url = job.data ? `${window.location.origin}/jobs/${encodeURIComponent(job.data.id)}` : "";
    const changed: Array<{ element: Element; attribute: string; previous: string | null }> = [];
    const update = (selector: string, attribute: string, value: string) => {
      const element = document.querySelector(selector);
      if (!element || !value) return;
      changed.push({ element, attribute, previous: element.getAttribute(attribute) });
      element.setAttribute(attribute, value);
    };
    document.title = title;
    update('link[rel="canonical"]', "href", url);
    update('meta[property="og:url"]', "content", url);
    update('meta[name="description"]', "content", description);
    update('meta[property="og:description"]', "content", description);
    update('meta[name="twitter:description"]', "content", description);
    update('meta[property="og:title"]', "content", title);
    update('meta[name="twitter:title"]', "content", title);
    return () => {
      document.title = previous;
      changed.forEach(({ element, attribute, previous: value }) => {
        if (value === null) element.removeAttribute(attribute);
        else element.setAttribute(attribute, value);
      });
    };
  }, [job.data]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F2444]">
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4">
          <Link to="/" className="flex items-center gap-3 font-semibold"><img src={BRAND.logo} alt="" className="h-10 w-10 object-contain" />{BRAND.name}</Link>
          <Link to="/#jobs" className="text-right text-sm font-semibold text-[#C2410C]">{copy.allOpenings}</Link>
        </div>
      </header>
      <main lang={language} className="mx-auto max-w-6xl px-5 pb-10 pt-3">
        <div className="mb-5 flex justify-end">
          <CandidateLanguageToggle language={language} onChange={setLanguage} />
        </div>
        {job.isPending && <p className="rounded-xl bg-white p-8">{copy.loading}</p>}
        {job.isError && (
          <div role="alert" className="rounded-xl border bg-white p-8">
            <h1 className="text-2xl font-bold">{closed ? copy.closedTitle : copy.jobError}</h1>
            <p className="mt-3 text-slate-600">{closed ? copy.closedHelp : copy.jobHelp}</p>
            <div className="mt-5 flex flex-wrap gap-4 font-semibold underline">
              {!closed && <button type="button" disabled={job.isFetching} onClick={() => job.refetch()}>{copy.retry}</button>}
              <Link to="/#jobs" className="text-[#C2410C]">{copy.allOpenings}</Link>
              <Link to="/#worker-registration">{copy.registerJob}</Link>
            </div>
            {closed && alternatives.isPending && <p role="status" className="mt-4">{copy.loading}</p>}
            {closed && alternatives.isError && <p className="mt-4">{copy.loadError}{" "}
              <button type="button" disabled={alternatives.isFetching} className="font-semibold underline" onClick={() => alternatives.refetch()}>{copy.retry}</button>
            </p>}
            {closed && alternatives.isSuccess && !suggestions.length && <p className="mt-4">{copy.noJobs}</p>}
            {closed && suggestions.length > 0 && <h2 className="mt-6 font-bold">{copy.otherJobs}</h2>}
            {closed && suggestions.map(item =>
              <Link key={item.id} to={`/jobs/${encodeURIComponent(item.id)}`} state={{ location: item.location, category: item.skill_category }} className="mt-4 block rounded-lg border p-4 hover:bg-slate-50">
                <strong>{jobText(item.title, language, item.title_kn)}</strong> · {jobText(item.location, language, item.location_kn)}
              </Link>)}
          </div>
        )}
        {job.data && !closed && (
          <>
            <div className="rounded-2xl bg-[#0F2444] p-7 text-white sm:p-10">
              <p className="text-xs font-bold uppercase tracking-widest text-orange-300">{copy.currentOpening} · {job.data.skill_category}</p>
              <h1 className="mt-3 text-3xl font-bold sm:text-4xl">{jobText(job.data.title, language, job.data.title_kn)}</h1>
              <p className="mt-3 flex items-center gap-2 text-slate-200"><MapPin className="h-4 w-4" />{jobText(job.data.location, language, job.data.location_kn)}</p>
              <a href="#apply" className="bws-btn-soft-lift mt-6 inline-flex rounded-md bg-[#C2410C] px-6 py-3 font-semibold text-white hover:bg-[#9A3412]">{copy.applyForJob}</a><div className="mt-3 inline-block rounded-lg bg-white p-1"><JobShare job={job.data} language={language} /></div>
            </div>
            <div className="mt-7 grid gap-7 lg:grid-cols-[1fr_1.25fr]">
              <section className="self-start rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
                <h2 className="flex items-center gap-2 text-xl font-semibold"><Briefcase className="h-5 w-5 text-[#C2410C]" />{copy.jobDetails}</h2>
                <dl className="mt-5 space-y-4 text-sm">
                  <div><dt className="font-medium">{copy.salary}</dt><dd>{salaryText(job.data, language)}<br /><PayEnquiry job={job.data} language={language} /></dd></div>
                  <Detail label={copy.experience} value={jobText(job.data.experience, language, job.data.experience_kn) || copy.discuss} />
                  <Detail label={copy.shift} value={jobText(job.data.shift, language, job.data.shift_kn) || copy.discuss} />
                  <Detail label={language === "kn" ? "ವಿದ್ಯಾರ್ಹತೆ" : "Qualification"} value={jobText(job.data.qualification, language, job.data.qualification_kn) || copy.discuss} />
                  <Detail label={language === "kn" ? "ಕೆಲಸದ ಸಮಯ" : "Working hours / days"} value={jobText(job.data.working_hours, language, job.data.working_hours_kn) || copy.discuss} />
                  <Detail label={language === "kn" ? "ಸೌಲಭ್ಯಗಳು / ಕಡಿತಗಳು" : "Benefits / deductions"} value={jobText(job.data.benefits, language, job.data.benefits_kn) || copy.discuss} />
                  <Detail label={copy.openings} value={String(job.data.openings)} />
                  <Detail label={copy.employer} value={job.data.employer_name || copy.confidentialEmployer} />
                  <Detail label={copy.posted} value={new Date(job.data.created_at).toLocaleDateString(language === "kn" ? "kn-IN" : "en-IN", { day: "numeric", month: "long", year: "numeric" })} />
                  {job.data.closing_date && <Detail label={copy.closingDate} value={new Date(`${job.data.closing_date}T12:00:00`).toLocaleDateString(language === "kn" ? "kn-IN" : "en-IN", { day: "numeric", month: "long", year: "numeric" })} />}
                </dl>
                {language === "kn" && job.data.description && !job.data.description_kn && <p className="mt-5 text-sm text-slate-600">{copy.descriptionEnglish}</p>}
                {(language === "kn" ? job.data.description_kn || job.data.description : job.data.description) && <p className="mt-6 whitespace-pre-line border-t pt-5 text-sm leading-relaxed text-slate-700">{language === "kn" ? job.data.description_kn || job.data.description : job.data.description}</p>}
                {!job.data.description && <p className="mt-6 border-t pt-5 text-sm text-slate-700">{copy.missingDescription} <a className="font-semibold text-[#C2410C] underline" href={BRAND.whatsapp}>WhatsApp</a></p>}
                <p className="mt-6 flex items-center gap-2 text-xs text-slate-500"><CalendarDays className="h-4 w-4" />{copy.reviewed}</p>
              </section>
              <section id="apply" className="scroll-mt-24 rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
                <h2 className="text-xl font-semibold">{copy.applyFor} {jobText(job.data.title, language, job.data.title_kn)}</h2>
                <p className="mt-2 mb-6 text-sm text-slate-600">{copy.linkedApplication}</p>
                <WorkerForm job={job.data} language={language} />
              </section>
            </div>
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between gap-5 border-b pb-3"><dt className="text-slate-500">{label}</dt><dd className="text-right font-semibold">{value}</dd></div>;
}
