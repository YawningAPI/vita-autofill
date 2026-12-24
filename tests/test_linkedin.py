from harness import case, events, field, main, open_page, panel_text, start, status, values

MESSAGE = "Vita doesn't fill LinkedIn Easy Apply. Use Apply on the company's own site, then press Start there."
EASY_APPLY = ('<div class="jobs-search-results-list"><div class="job-card-container" data-job-id="1"><a href="#1">Engineer</a></div></div>'
              '<button type="button" class="jobs-apply-button" aria-label="Easy Apply to Engineer">Easy Apply</button>'
              '<div class="jobs-easy-apply-modal" role="dialog"><form id="f">' + field('Mobile phone number', 'phone') +
              '<button type="button" aria-label="Continue to next step">Next</button>'
              '<button type="submit" aria-label="Submit application">Submit application</button></form></div>')


@case('LinkedIn: Start does nothing to the page and says why')
def t(b):
    for host in ['www.linkedin.com', 'uk.linkedin.com']:
        p = open_page(b, EASY_APPLY, url=f'https://{host}/jobs/view/1/')
        start(p)
        p.wait_for_timeout(5000)
        assert events(p) == [], events(p)
        assert values(p)['phone'] == ''
        assert MESSAGE in panel_text(p), panel_text(p)
        assert status(p)['running'] is False


@case('a look-alike host is not treated as LinkedIn')
def t2(b):
    p = open_page(b, field('First name', 'fn'), url='https://notlinkedin.com/apply')
    start(p)
    p.wait_for_timeout(5000)
    assert values(p)['fn'] == 'Asha'


@case('saved history can still be read')
def t3(b):
    p = open_page(b, '', profile={'appliedJobs': [{'id': 1, 'title': 'Old job'}]})
    p.wait_for_timeout(200)
    assert p.evaluate("__send({action: 'exportJobs'})")['jobs'] == [{'id': 1, 'title': 'Old job'}]


main()
