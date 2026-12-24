from lib.service_pages import GUIDES, guide


def test_service_guides_are_self_contained():
    for slug in GUIDES:
        page = guide(slug, "https://example.org")
        assert f'<link rel="canonical" href="https://example.org/services/{slug}">' in page
        assert '/#manpower-request' in page and 'wa.me/' in page
        assert page.count('<li>') == 3 and "application/ld+json" in page
