from harness import case, field, main, open_page, script_list, start, values


@case('fills a basic form')
def t(b):
    p = open_page(b, field('First name', 'fn') + field('Email', 'em'))
    start(p)
    p.wait_for_timeout(5000)
    assert values(p) == {'fn': 'Asha', 'em': 'asha@example.com'}, values(p)


@case('both injection lists match')
def t2(b):
    assert script_list('background.js') == script_list('popup.js')


main()
