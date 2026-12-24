"""Public employer guides. Render the complete page without requiring JavaScript."""
import json
from html import escape
from urllib.parse import quote

GUIDES = {
    "manufacturing": (
        "Manufacturing staffing", "Plan a production shift",
        "Tell us which stations need people, how the shifts rotate and which tasks require prior experience.",
        [
            ("Map the line", "List each station separately. Distinguish assembly and inspection work from material handling and machine operation."),
            ("Describe the shift", "Include start and finish times, weekly offs, handover time and transport for early or late shifts."),
            ("Define site requirements", "Identify the safety induction, protective equipment and any machine-specific authorisation needed before work starts."),
        ],
        "We need 6 assembly helpers and 2 experienced operators for a day shift in Mysuru. Please discuss the induction schedule and joining dates.",
    ),
    "warehouse": (
        "Warehouse staffing", "Plan for the busiest dispatch window",
        "For a warehouse staffing enquiry, share your receiving and dispatch windows along with the headcount for each activity.",
        [
            ("Separate the roles", "Break out receiving, picking, packing and loading. Mention barcode scanners, stock software and any required licences."),
            ("Size the peak", "Give the usual cartons per shift and the peak volume during promotions or month end. Include the dates of the extra demand."),
            ("Share access details", "Describe loading bays, lifting limits, transport arrangements and the reporting point for each shift."),
        ],
        "Our Mysuru warehouse needs 8 pickers and 4 dispatch helpers for two weeks during peak demand. Can we discuss shifts and availability?",
    ),
    "packaging": (
        "Packaging staffing", "Prepare a packing team brief",
        "Share your product type, packing steps and quality checks so we can discuss staffing for your packing line in Mysuru.",
        [
            ("Explain the product", "Describe pack sizes and materials, whether the work is manual or machine-assisted, and the expected units per shift."),
            ("Specify the checks", "List label checks, batch coding, sealing and count verification. Mention who signs off rejected packs."),
            ("Plan the start", "Include training time, hygiene rules, the shift supervisor and whether this is a short production run or an ongoing requirement."),
        ],
        "We need a team for manual packing, label checks and carton sealing in Mysuru. Please discuss training time and a start date.",
    ),
}


def guide(slug, domain):
    service, heading, intro, steps, example = GUIDES[slug]
    title = service + " in Mysuru"
    url = domain + "/services/" + slug
    schema = json.dumps({"@context":"https://schema.org","@type":"Service","name":title,
                         "url":url, "areaServed":"Mysuru", "provider":{"@type":"Organization",
                         "name":"Brothers Workforce Solutions","url":domain+"/"}})
    items = "".join(f"<li><h3>{escape(label)}</h3><p>{escape(body)}</p></li>" for label,body in steps)
    links = "".join(f'<a href="/services/{key}">{value[0]}</a>' for key,value in GUIDES.items() if key!=slug)
    return f"""<!doctype html><html lang="en-IN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} | Brothers Workforce Solutions</title><meta name="description" content="{escape(intro)}">
<link rel="canonical" href="{url}"><meta property="og:url" content="{url}">
<meta property="og:title" content="{title}"><meta property="og:description" content="{escape(intro)}">
<link rel="stylesheet" href="/staffing.css"><script type="application/ld+json">{schema}</script></head>
<body><header><a href="/">Brothers Workforce Solutions</a><a href="tel:+919606333542">+91 96063 33542</a></header>
<main><section><small>MYSURU · EMPLOYER GUIDE</small><h1>{title}</h1><p>{intro}</p>
<a class="cta" href="/#manpower-request">Request workers</a> <a lang="kn" href="/#manpower-request">ಕೆಲಸಗಾರರನ್ನು ವಿನಂತಿಸಿ</a></section>
<h2>{heading}</h2><ol>{items}</ol>
<aside><h2>Example enquiry</h2><p>{example}</p>
<a class="cta" href="https://wa.me/919606333542?text={quote('Hello BWS, I would like to discuss '+title+'.')}">Discuss on WhatsApp</a>
<p>Include your worksite, required headcount and preferred start date. Availability and rates are confirmed after discussion.</p></aside>
<footer>{links}<a href="/privacy">Privacy</a></footer></main></body></html>"""
