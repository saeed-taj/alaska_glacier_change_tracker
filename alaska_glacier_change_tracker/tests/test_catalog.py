import json

from server import catalog as cat_mod
from server.catalog import Catalog, summarize


def test_summarize_reads_new_and_legacy_meta():
    new = {"results": {"area_km2_predicted": 20.7, "area_km2_rgi": 17.6}, "processing": {"processed_at": "t"}}
    old = {"area_km2_predicted": 20.62, "area_km2_rgi": 17.567}
    assert summarize(new, True)["area_km2_predicted"] == 20.7
    assert summarize(old, False)["area_km2_predicted"] == 20.62


def test_persists_and_survives_corrupt_file(tmp_path):
    p = tmp_path / "catalog.json"
    c = Catalog(p)
    c.set_ready("gulkana", 2003, {"results": {"area_km2_predicted": 20.6}})
    c.set_synced("gulkana", 2003)
    assert Catalog(p).years("gulkana")[2003]["synced"] is True       # a fresh instance reads the saved file
    p.write_text("{ not json")
    assert Catalog(p).years("gulkana") == {}                         # corrupt cache never crashes startup


def test_rebuild_from_disk(tmp_path, monkeypatch):
    from server import config
    monkeypatch.setattr(config, "PACKAGES_DIR", tmp_path / "packages")
    d = config.PACKAGES_DIR / "gulkana" / "2006"
    d.mkdir(parents=True)
    (d / "meta.json").write_text(json.dumps({"results": {"area_km2_predicted": 20.7}}))
    (d / ".synced").touch()
    monkeypatch.setattr(cat_mod.storage, "remote_years", lambda g: (_ for _ in ()).throw(OSError("offline")))
    c = Catalog(tmp_path / "c.json")
    c.rebuild(["gulkana"])                                            # bucket offline: still rebuilds from disk
    assert c.years("gulkana")[2006]["synced"] is True
