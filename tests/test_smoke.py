from harness import case, field, main, open_page, start, values, wait_idle


@case('fills a basic form')
def t(b):
    p = open_page(b, field('First name', 'fn') + field('Email', 'em'))
    start(p)
    wait_idle(p)
    assert values(p) == {'fn': 'Asha', 'em': 'asha@example.com'}, values(p)


main()
