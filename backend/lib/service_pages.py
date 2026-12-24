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


KANNADA = {
    "manufacturing": ("ಉತ್ಪಾದನಾ ಘಟಕಕ್ಕೆ ಸಿಬ್ಬಂದಿ", "ಯಂತ್ರಗಳ ವಿವರ, ಬೇಕಾದ ಕೌಶಲ್ಯ, ಸುರಕ್ಷತಾ ತರಬೇತಿ ಮತ್ತು ಪ್ರತಿ ಪಾಳಿಯ ಕೆಲಸದ ಗುರಿಯನ್ನು ತಿಳಿಸಿ."),
    "warehouse": ("ಗೋದಾಮಿಗೆ ಸಿಬ್ಬಂದಿ", "ಸರಕುಗಳ ತೂಕ, ಸಾಮಾನು ಎತ್ತುವ ವಿಧಾನ, ಸ್ಕ್ಯಾನರ್ ಬಳಕೆ ಮತ್ತು ಸರಕು ಬರುವ ಹಾಗೂ ಹೊರಡುವ ಸಮಯವನ್ನು ತಿಳಿಸಿ."),
    "packaging": ("ಪ್ಯಾಕಿಂಗ್ ಕೆಲಸಕ್ಕೆ ಸಿಬ್ಬಂದಿ", "ಉತ್ಪನ್ನದ ಗಾತ್ರ, ಪ್ಯಾಕಿಂಗ್ ವಿಧಾನ, ಲೇಬಲ್ ಪರಿಶೀಲನೆ ಮತ್ತು ಪ್ರತಿ ಪಾಳಿಗೆ ಎಷ್ಟು ಪ್ಯಾಕೆಟ್ ಬೇಕು ಎಂದು ತಿಳಿಸಿ."),
}


KN_STEPS = {
    "manufacturing": (
        ("ಕೆಲಸದ ವಿಭಾಗಗಳು", "ಜೋಡಣೆ, ಗುಣಮಟ್ಟ ಪರಿಶೀಲನೆ, ಸಾಮಗ್ರಿ ಸಾಗಣೆ ಮತ್ತು ಯಂತ್ರ ಚಾಲನೆಗೆ ಪ್ರತ್ಯೇಕವಾಗಿ ಎಷ್ಟು ಜನ ಬೇಕು ಎಂದು ತಿಳಿಸಿ."),
        ("ಪಾಳಿಯ ವಿವರಗಳು", "ಪ್ರಾರಂಭ ಮತ್ತು ಮುಕ್ತಾಯದ ಸಮಯ, ವಾರದ ರಜೆ, ಪಾಳಿ ಬದಲಾವಣೆಗೆ ಬೇಕಾದ ಸಮಯ ಹಾಗೂ ಬೆಳಗಿನ ಅಥವಾ ರಾತ್ರಿಯ ಸಾರಿಗೆ ವಿವರಗಳನ್ನು ಸೇರಿಸಿ."),
        ("ಸುರಕ್ಷತೆ", "ಕೆಲಸ ಆರಂಭಿಸುವ ಮೊದಲು ಅಗತ್ಯವಿರುವ ಸುರಕ್ಷತಾ ತರಬೇತಿ, ರಕ್ಷಣಾ ಸಾಧನಗಳು ಮತ್ತು ಯಂತ್ರ ನಡೆಸಲು ಬೇಕಾದ ಅನುಮತಿಗಳನ್ನು ತಿಳಿಸಿ."),
        "ಮೈಸೂರಿನಲ್ಲಿ ಹಗಲು ಪಾಳಿಗೆ ಆರು ಜೋಡಣೆ ಸಹಾಯಕರು ಮತ್ತು ಇಬ್ಬರು ಅನುಭವಿ ಯಂತ್ರ ಚಾಲಕರು ಬೇಕು. ತರಬೇತಿ ಹಾಗೂ ಕೆಲಸಕ್ಕೆ ಸೇರುವ ದಿನಾಂಕಗಳ ಬಗ್ಗೆ ಚರ್ಚಿಸೋಣ.",
    ),
    "warehouse": (
        ("ಕೆಲಸದ ಹಂಚಿಕೆ", "ಸರಕು ಸ್ವೀಕಾರ, ಆಯ್ಕೆ, ಪ್ಯಾಕಿಂಗ್ ಮತ್ತು ಲೋಡಿಂಗ್‌ಗೆ ಎಷ್ಟು ಜನ ಬೇಕು ಎಂದು ತಿಳಿಸಿ. ಬಾರ್‌ಕೋಡ್ ಸ್ಕ್ಯಾನರ್, ದಾಸ್ತಾನು ತಂತ್ರಾಂಶ ಮತ್ತು ಪರವಾನಗಿ ಅಗತ್ಯಗಳನ್ನು ಸೇರಿಸಿ."),
        ("ಹೆಚ್ಚಿನ ಕೆಲಸದ ಸಮಯ", "ಸಾಮಾನ್ಯ ದಿನಗಳಲ್ಲಿ ಮತ್ತು ಬೇಡಿಕೆ ಹೆಚ್ಚಿರುವ ದಿನಗಳಲ್ಲಿ ಪ್ರತಿ ಪಾಳಿಗೆ ಎಷ್ಟು ಪೆಟ್ಟಿಗೆಗಳನ್ನು ನಿರ್ವಹಿಸಬೇಕು ಎಂದು ತಿಳಿಸಿ."),
        ("ಪ್ರವೇಶ ಮತ್ತು ಸಾರಿಗೆ", "ಸರಕು ತುಂಬುವ ಸ್ಥಳ, ಎತ್ತಬಹುದಾದ ತೂಕದ ಮಿತಿ, ಸಾರಿಗೆ ವ್ಯವಸ್ಥೆ ಮತ್ತು ಪ್ರತಿ ಪಾಳಿಗೆ ಹಾಜರಾಗಬೇಕಾದ ಸ್ಥಳವನ್ನು ತಿಳಿಸಿ."),
        "ಮೈಸೂರಿನ ಗೋದಾಮಿಗೆ ಸರಕು ಆಯ್ಕೆ ಮತ್ತು ಪ್ಯಾಕಿಂಗ್ ಮಾಡಲು ಸಿಬ್ಬಂದಿ ಬೇಕು. ಸರಕು ರವಾನೆಯ ಸಮಯ ಮತ್ತು ತರಬೇತಿಯ ಬಗ್ಗೆ ಚರ್ಚಿಸೋಣ.",
    ),
    "packaging": (
        ("ಉತ್ಪನ್ನದ ವಿವರ", "ಪ್ಯಾಕೆಟ್ ಗಾತ್ರ, ಬಳಸುವ ಸಾಮಗ್ರಿ, ಕೈಯಿಂದ ಅಥವಾ ಯಂತ್ರದಿಂದ ಮಾಡುವ ಕೆಲಸ ಮತ್ತು ಪ್ರತಿ ಪಾಳಿಯ ಗುರಿಯನ್ನು ತಿಳಿಸಿ."),
        ("ಗುಣಮಟ್ಟ ಪರಿಶೀಲನೆ", "ಲೇಬಲ್, ಬ್ಯಾಚ್ ಸಂಖ್ಯೆ, ಸೀಲ್ ಮತ್ತು ಎಣಿಕೆಯ ಪರಿಶೀಲನೆಯ ಬಗ್ಗೆ ತಿಳಿಸಿ. ತಿರಸ್ಕರಿಸಿದ ಪ್ಯಾಕೆಟ್‌ಗಳ ಬಗ್ಗೆ ಯಾರು ನಿರ್ಧರಿಸುತ್ತಾರೆ ಎಂಬುದನ್ನು ಸೇರಿಸಿ."),
        ("ಕೆಲಸದ ಪ್ರಾರಂಭ", "ತರಬೇತಿಯ ಅವಧಿ, ಸ್ವಚ್ಛತೆಯ ನಿಯಮಗಳು, ಮೇಲ್ವಿಚಾರಕರ ವಿವರ ಮತ್ತು ಕೆಲಸ ತಾತ್ಕಾಲಿಕವೇ ಅಥವಾ ನಿರಂತರವೇ ಎಂದು ತಿಳಿಸಿ."),
        "ಮೈಸೂರಿನಲ್ಲಿ ಕೈಯಿಂದ ಪ್ಯಾಕಿಂಗ್ ಮಾಡಲು, ಲೇಬಲ್ ಪರಿಶೀಲಿಸಲು ಮತ್ತು ಪೆಟ್ಟಿಗೆಗಳನ್ನು ಮುಚ್ಚಲು ತಂಡ ಬೇಕು. ತರಬೇತಿ ಮತ್ತು ಪ್ರಾರಂಭದ ದಿನಾಂಕದ ಬಗ್ಗೆ ಚರ್ಚಿಸೋಣ.",
    ),
}


def guide(slug, domain):
    service, heading, intro, steps, example = GUIDES[slug]
    *kn_steps, kn_example = KN_STEPS[slug]
    kn_content = "".join(f"<h3>{title}</h3><p>{description}</p>" for title, description in kn_steps)
    kn_title, kn_note = KANNADA[slug]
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
<details lang="kn"><summary>ಕನ್ನಡದಲ್ಲಿ ಓದಿ · {kn_title}</summary>
<h2>{kn_title}</h2><p>{kn_note}</p>{kn_content}
<h3>ವಿಚಾರಣೆಯ ಉದಾಹರಣೆ</h3><p>{kn_example}</p>
<a href="https://wa.me/919606333542?text={quote('ನಮಸ್ಕಾರ, ' + kn_title + ' ಬೇಕು. ವಿವರಗಳನ್ನು ಚರ್ಚಿಸೋಣ.')}">ವಾಟ್ಸಾಪ್‌ನಲ್ಲಿ ಚರ್ಚಿಸಿ</a><p>ಕೆಲಸದ ಸ್ಥಳ, ಪಾಳಿಯ ಸಮಯ, ಬೇಕಾದ ಜನರ ಸಂಖ್ಯೆ ಮತ್ತು ಕೆಲಸ ಪ್ರಾರಂಭಿಸುವ ದಿನಾಂಕವನ್ನು ತಿಳಿಸಿ. ಚರ್ಚೆಯ ನಂತರ ಲಭ್ಯತೆ ಮತ್ತು ದರವನ್ನು ಖಚಿತಪಡಿಸುತ್ತೇವೆ.</p>
<a href="/#manpower-request">ಸಿಬ್ಬಂದಿಗಾಗಿ ವಿನಂತಿ ಕಳುಹಿಸಿ</a></details>
<h2>{heading}</h2><ol>{items}</ol>
<aside><h2>Example enquiry</h2><p>{example}</p>
<a class="cta" href="https://wa.me/919606333542?text={quote('Hello BWS, I would like to discuss '+title+'.')}">Discuss on WhatsApp</a>
<p>Include your worksite, required headcount and preferred start date. Availability and rates are confirmed after discussion.</p></aside>
<footer>{links}<a href="/privacy">Privacy</a></footer></main><script defer src="/guide-events.js"></script></body></html>"""
