"""Explicit two-step Studio save for HTTP integration fixtures."""


def save_draft(api, path, draft):
    prepared = api(path + '/prepare', draft)
    assert prepared['intent'] == draft and prepared['confirmation']
    reply = api(path, dict(draft, confirmation=prepared['confirmation']))
    assert reply['confirmation'] == prepared['confirmation'] and reply['state'] == 'committed'
    return reply
