"""Give urllib a set of root certificates to trust.

The packaged macOS app carries its own OpenSSL, which looks for root
certificates at the path of the Python it was built with. That path does not
exist on a user's Mac, so every ``urllib`` HTTPS request failed with
CERTIFICATE_VERIFY_FAILED ("unable to get local issuer certificate"). The
``requests`` calls were unaffected: they use certifi's bundle.

``ensure_ca_bundle()`` points OpenSSL at that same bundle when, and only when,
it has none of its own. Certificate checking stays on.
"""

import os
import ssl
import sys


def _has_default_certificates() -> bool:
    # cafile and capath are None when the path is missing, whether it is
    # OpenSSL's own or came from SSL_CERT_FILE / SSL_CERT_DIR.
    paths = ssl.get_default_verify_paths()
    if paths.cafile:
        return True
    if not paths.capath:
        return False
    try:
        return bool(os.listdir(paths.capath))
    except OSError:
        return False


def ensure_ca_bundle() -> bool:
    """Set SSL_CERT_FILE to certifi's bundle if OpenSSL has no certificates.

    Call it before the first HTTPS request. Returns whether it set the
    variable. Windows is left alone: Python reads the system store there.
    """
    if sys.platform == "win32" or _has_default_certificates():
        return False
    try:
        import certifi
    except ImportError:  # pragma: no cover - a declared dependency
        return False
    bundle = certifi.where()
    if not os.path.isfile(bundle):
        return False
    os.environ["SSL_CERT_FILE"] = bundle
    return True
