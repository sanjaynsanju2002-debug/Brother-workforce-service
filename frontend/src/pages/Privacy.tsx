import { useEffect } from "react";
import { Link } from "react-router-dom";
import { BRAND } from "@/lib/brand";
import Footer from "@/components/site/Footer";

export default function Privacy() {
  useEffect(() => {
    const previous = document.title;
    document.title = `Privacy Notice | ${BRAND.name}`;
    return () => { document.title = previous; };
  }, []);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F2444]">
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-4">
          <Link to="/" className="flex items-center gap-3 font-semibold"><img src={BRAND.logo} alt="" className="h-10 w-10 object-contain" />{BRAND.name}</Link>
          <Link to="/" className="text-sm font-semibold text-[#C2410C]">Back to website</Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-5 py-12">
        <p className="text-xs font-bold uppercase tracking-widest text-[#C2410C]">Your information</p>
        <h1 className="mt-2 text-4xl font-bold">Privacy Notice</h1>
        <p className="mt-3 text-sm text-slate-500">Updated 14 December 2026</p>
        <div className="mt-8 space-y-8 rounded-xl border border-slate-200 bg-white p-6 leading-relaxed text-slate-700 sm:p-10">
          <section>
            <h2 className="text-xl font-semibold text-[#0F2444]">Information you give us</h2>
            <p className="mt-2">For job registration, we collect the details you enter, such as your name, mobile number, location, skills, experience, and any optional resume. When you apply for a listed job, we also record which job you chose. For manpower enquiries, we collect company and contact details along with the requirement you submit.</p>
          </section>
          <section>
            <h2 className="text-xl font-semibold text-[#0F2444]">How we use it</h2>
            <p className="mt-2">Our workforce team reviews applications, contacts candidates about relevant opportunities, and responds to employer enquiries. If you agree when applying, the team may share a relevant candidate profile with an employer for recruitment. Submitting a profile does not guarantee placement.</p>
          </section>
          <section>
            <h2 className="text-xl font-semibold text-[#0F2444]">Website activity</h2>
            <p className="mt-2">We count anonymous website visits to understand activity. A browser session flag prevents repeat counts in the same session. Admin sign-in uses a secure session cookie. The visit counter does not store your name or phone number. We also count basic form and contact actions to understand which journeys are useful; event records do not contain form answers or resumes. Request limits use short-lived, hashed network identifiers to reduce spam.</p>
            <p className="mt-2">On public pages, Google Tag Manager receives action names such as application saved and contact link clicked. Google Analytics may measure these actions. It may use cookies and browser or device information. The analytics setup keeps advertising consent denied and does not load in Admin or employee attendance.</p>
          </section>
          <section>
            <h2 className="text-xl font-semibold text-[#0F2444]">Storage and removal</h2>
            <p className="mt-2">Applications, enquiries, and optional resumes are kept in the service's records for our team to manage recruitment and enquiries. We review older recruitment records for continued relevance and handle correction or removal requests. Recruitment records are not automatically deleted: records linked to employment or financial obligations may need to be retained. You can ask us to correct or remove your details by emailing <a className="font-medium text-[#C2410C] underline" href={`mailto:${BRAND.email}`}>{BRAND.email}</a>. Our admin team can remove an application and its stored resume.</p>
          </section>
          <section>
            <h2 className="text-xl font-semibold text-[#0F2444]">Workforce and attendance records</h2>
            <p className="mt-2">For deployed employees we manage work assignments, attendance punches, approved attendance, payroll and related employment documents. Attendance records server-recorded check-in and check-out times. Managers review attendance before payroll. Access is limited according to staff roles; an attendance account can access only its assigned companies.</p>
          </section>
          <section>
            <h2 className="text-xl font-semibold text-[#0F2444]">Service providers and security</h2>
            <p className="mt-2">Hosting, database, file storage and email providers process information to operate this service. Data may be processed outside India. We use private authenticated access for workforce and financial records. Attendance sign-in credentials are held in browser memory and cleared when the page reloads or you sign out. Contact us for questions about providers or data handling.</p>
          </section>
          <section>
            <h2 className="text-xl font-semibold text-[#0F2444]">Contact</h2>
            <p className="mt-2">Brothers Workforce Solutions, {BRAND.location}. Email <a className="font-medium text-[#C2410C] underline" href={`mailto:${BRAND.email}`}>{BRAND.email}</a> or call <a className="font-medium text-[#C2410C] underline" href={`tel:${BRAND.phoneRaw}`}>{BRAND.phone}</a>.</p>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}
