from scripts.isolated_restore import ASSETS, supplements


def test_supplement_only_missing_known_logos():
    clients = [dict(id=str(i), name=name, logo_filename="old.png")
               for i, name in enumerate(ASSETS)]
    data = dict(clients=clients, client_logos=[])
    logos = list(supplements(data))
    assert [r["content_type"] for r in logos] == ["image/png", "image/jpeg"]
    data["client_logos"].append(logos[0])
    assert list(supplements(data)) == logos[1:]
    clients.append(dict(clients[1], id="duplicate-name"))
    assert not list(supplements(data))


def test_no_supplements_for_unrelated_or_removed_logos():
    clients = [dict(id="1", name="Other", logo_filename="ssbt.png"),
               dict(id="2", name="SSB Technologies")]
    assert not list(supplements(dict(clients=clients, client_logos=[])))
