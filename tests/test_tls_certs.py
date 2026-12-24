"""The packaged macOS app has no OpenSSL root certificates of its own."""

import os
import ssl
import sys

import certifi
import pytest

from mtga_tracker import app, dashboard, main, tls_certs


@pytest.fixture
def no_certificates(monkeypatch, tmp_path):
    """OpenSSL's built-in paths do not exist, as in the packaged Mac app."""
    real = ssl.get_default_verify_paths()

    def paths():
        cafile = os.environ.get("SSL_CERT_FILE", str(tmp_path / "missing.pem"))
        capath = os.environ.get("SSL_CERT_DIR", str(tmp_path / "missing"))
        return real._replace(
            cafile=cafile if os.path.isfile(cafile) else None,
            capath=capath if os.path.isdir(capath) else None,
        )

    # setenv first, so monkeypatch also undoes what ensure_ca_bundle() sets.
    for name in ("SSL_CERT_FILE", "SSL_CERT_DIR"):
        monkeypatch.setenv(name, "")
        monkeypatch.delenv(name)
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setattr(tls_certs.ssl, "get_default_verify_paths", paths)


def test_uses_certifi_when_there_are_no_certificates(no_certificates):
    assert tls_certs.ensure_ca_bundle() is True
    assert os.environ["SSL_CERT_FILE"] == certifi.where()
    # urllib builds its context this way: certificates load, checking stays on.
    context = ssl.create_default_context()
    assert context.cert_store_stats()["x509_ca"] > 0
    assert context.verify_mode == ssl.CERT_REQUIRED
    assert context.check_hostname is True


def test_keeps_the_users_own_bundle(no_certificates, monkeypatch, tmp_path):
    own = tmp_path / "company.pem"
    own.write_text("")
    monkeypatch.setenv("SSL_CERT_FILE", str(own))
    assert tls_certs.ensure_ca_bundle() is False
    assert os.environ["SSL_CERT_FILE"] == str(own)


def test_replaces_a_bundle_that_is_gone(no_certificates, monkeypatch, tmp_path):
    # An updated app can inherit the path of the version it replaced.
    monkeypatch.setenv("SSL_CERT_FILE", str(tmp_path / "old-version.pem"))
    assert tls_certs.ensure_ca_bundle() is True
    assert os.environ["SSL_CERT_FILE"] == certifi.where()


def test_an_empty_certificate_folder_does_not_count(no_certificates, monkeypatch, tmp_path):
    folder = tmp_path / "certs"
    folder.mkdir()
    monkeypatch.setenv("SSL_CERT_DIR", str(folder))
    assert tls_certs.ensure_ca_bundle() is True


def test_a_filled_certificate_folder_is_kept(no_certificates, monkeypatch, tmp_path):
    folder = tmp_path / "certs"
    folder.mkdir()
    (folder / "0a1b2c3d.0").write_text("")
    monkeypatch.setenv("SSL_CERT_DIR", str(folder))
    assert tls_certs.ensure_ca_bundle() is False


def test_windows_keeps_the_system_store(no_certificates, monkeypatch):
    monkeypatch.setattr(sys, "platform", "win32")
    assert tls_certs.ensure_ca_bundle() is False
    assert "SSL_CERT_FILE" not in os.environ


@pytest.mark.parametrize("module", [app, dashboard, main], ids=lambda m: m.__name__)
def test_every_entry_point_sets_it_up_first(module, monkeypatch):
    calls = []
    monkeypatch.setattr(tls_certs, "ensure_ca_bundle", lambda: calls.append(True) or False)
    monkeypatch.setattr(sys, "argv", ["tapps", "--help"])
    with pytest.raises(SystemExit):
        module.main()
    assert calls == [True]
