# NPR Podcast & Transcript Player
import os

# httpx/httpcore crash if ALL_PROXY uses the non-standard "socks://" scheme.
# When HTTP_PROXY/HTTPS_PROXY are already configured, drop ALL_PROXY/all_proxy
# so httpx and huggingface_hub use the HTTP/HTTPS proxy cleanly.
if os.environ.get("HTTP_PROXY") or os.environ.get("HTTPS_PROXY") or os.environ.get("http_proxy") or os.environ.get("https_proxy"):
    for _k in ("ALL_PROXY", "all_proxy"):
        if os.environ.get(_k, "").startswith("socks://"):
            os.environ.pop(_k, None)
