import requests
import time

class ProviderError(RuntimeError):
    pass


def _url(base, path):
    return base.rstrip("/") + path


def ollama_models(base_url, timeout=8):
    """Return list of installed model names."""
    try:
        r = requests.get(_url(base_url, "/api/tags"), timeout=timeout)
        r.raise_for_status()
        return [m.get("name") for m in r.json().get("models", [])]
    except requests.RequestException as exc:
        raise ProviderError(f"Ollama connection failed: {exc}") from exc


def ollama_models_detailed(base_url, timeout=10):
    """Return full model list with size, modified, details when available."""
    try:
        r = requests.get(_url(base_url, "/api/tags"), timeout=timeout)
        r.raise_for_status()
        models = []
        for m in r.json().get("models", []):
            details = m.get("details") or {}
            models.append({
                "name": m.get("name") or "",
                "model": m.get("model") or m.get("name") or "",
                "size": m.get("size") or 0,
                "digest": m.get("digest") or "",
                "modified_at": m.get("modified_at") or "",
                "family": details.get("family") or details.get("families") or "",
                "parameter_size": details.get("parameter_size") or "",
                "quantization_level": details.get("quantization_level") or "",
                "format": details.get("format") or "",
                "parent_model": details.get("parent_model") or "",
            })
        return models
    except requests.RequestException as exc:
        raise ProviderError(f"Ollama connection failed: {exc}") from exc


def ollama_show(base_url, model, timeout=20):
    """Return detailed model info (modelfile, parameters, template, capabilities)."""
    try:
        r = requests.post(_url(base_url, "/api/show"), json={"name": model}, timeout=timeout)
        r.raise_for_status()
        data = r.json()
        details = data.get("details") or {}
        model_info = data.get("model_info") or data.get("info") or {}
        # Heuristic capability tags
        name_l = (model or "").lower()
        caps = []
        if any(x in name_l for x in ("llava", "vision", "minicpm-v", "moondream", "bakllava", "qwen2-vl", "clip")):
            caps.append("vision")
        if any(x in name_l for x in ("embed", "nomic-embed", "bge-", "e5-", "mxbai-embed", "snowflake-arctic-embed")):
            caps.append("embedding")
        if any(x in name_l for x in ("coder", "code", "deepseek-coder", "starcoder", "codellama", "qwen2.5-coder", "codestral")):
            caps.append("code")
        if not caps:
            caps.append("chat")
        # context length guesses from model_info keys
        ctx = None
        for k, v in (model_info.items() if isinstance(model_info, dict) else []):
            kl = str(k).lower()
            if "context_length" in kl or kl.endswith(".context_length"):
                try:
                    ctx = int(v)
                except Exception:
                    pass
        return {
            "name": model,
            "modelfile": data.get("modelfile") or "",
            "parameters": data.get("parameters") or "",
            "template": data.get("template") or "",
            "details": details,
            "model_info": model_info,
            "capabilities": caps,
            "context_length": ctx,
            "license": (data.get("license") or "")[:500],
        }
    except requests.RequestException as exc:
        detail = getattr(getattr(exc, "response", None), "text", "")
        raise ProviderError(f"Ollama show failed: {exc} {detail[:300]}") from exc


def ollama_ps(base_url, timeout=8):
    """List models currently loaded in memory."""
    try:
        r = requests.get(_url(base_url, "/api/ps"), timeout=timeout)
        r.raise_for_status()
        running = []
        for m in r.json().get("models", []):
            size_vram = m.get("size_vram") or m.get("size") or 0
            running.append({
                "name": m.get("name") or m.get("model") or "",
                "model": m.get("model") or m.get("name") or "",
                "size": m.get("size") or 0,
                "size_vram": size_vram,
                "digest": m.get("digest") or "",
                "expires_at": m.get("expires_at") or "",
                "details": m.get("details") or {},
            })
        return running
    except requests.RequestException as exc:
        raise ProviderError(f"Ollama ps failed: {exc}") from exc


def ollama_pull(base_url, model, timeout=600):
    """Pull/install a model (non-streaming, waits until done)."""
    try:
        r = requests.post(
            _url(base_url, "/api/pull"),
            json={"name": model, "stream": False},
            timeout=timeout,
        )
        r.raise_for_status()
        data = r.json() if r.content else {}
        return {"ok": True, "status": data.get("status") or "success", "model": model}
    except requests.RequestException as exc:
        detail = getattr(getattr(exc, "response", None), "text", "")
        raise ProviderError(f"Ollama pull failed: {exc} {detail[:400]}") from exc


def ollama_delete(base_url, model, timeout=30):
    try:
        r = requests.request("DELETE", _url(base_url, "/api/delete"), json={"name": model}, timeout=timeout)
        r.raise_for_status()
        return {"ok": True, "model": model}
    except requests.RequestException as exc:
        detail = getattr(getattr(exc, "response", None), "text", "")
        raise ProviderError(f"Ollama delete failed: {exc} {detail[:300]}") from exc


def ollama_unload(base_url, model, timeout=60):
    """Unload model from memory by generating with keep_alive=0."""
    try:
        r = requests.post(
            _url(base_url, "/api/generate"),
            json={"model": model, "prompt": "", "keep_alive": 0, "stream": False},
            timeout=timeout,
        )
        # Some versions return 200 even when already unloaded
        if r.status_code >= 400:
            raise ProviderError(r.text[:300])
        return {"ok": True, "model": model, "action": "unload"}
    except requests.RequestException as exc:
        detail = getattr(getattr(exc, "response", None), "text", "")
        raise ProviderError(f"Ollama unload failed: {exc} {detail[:300]}") from exc


def ollama_pin(base_url, model, timeout=120):
    """Keep model loaded by a tiny generate with keep_alive=-1 (indefinite)."""
    try:
        r = requests.post(
            _url(base_url, "/api/generate"),
            json={
                "model": model,
                "prompt": "ping",
                "keep_alive": -1,
                "stream": False,
                "options": {"num_predict": 1},
            },
            timeout=timeout,
        )
        r.raise_for_status()
        return {"ok": True, "model": model, "action": "pin", "keep_alive": -1}
    except requests.RequestException as exc:
        detail = getattr(getattr(exc, "response", None), "text", "")
        raise ProviderError(f"Ollama pin failed: {exc} {detail[:300]}") from exc


def ollama_benchmark(base_url, model, prompt=None, timeout=180):
    """Simple speed benchmark: one generate call, report tokens/s and latencies."""
    prompt = prompt or "Write a short paragraph about the benefits of local AI models."
    t0 = time.perf_counter()
    try:
        r = requests.post(
            _url(base_url, "/api/generate"),
            json={
                "model": model,
                "prompt": prompt,
                "stream": False,
                "options": {"num_predict": 64, "temperature": 0.2},
            },
            timeout=timeout,
        )
        r.raise_for_status()
        data = r.json()
    except requests.RequestException as exc:
        detail = getattr(getattr(exc, "response", None), "text", "")
        raise ProviderError(f"Benchmark failed: {exc} {detail[:300]}") from exc
    elapsed = time.perf_counter() - t0
    eval_count = data.get("eval_count") or 0
    prompt_eval_count = data.get("prompt_eval_count") or 0
    total_duration_ns = data.get("total_duration") or 0
    load_duration_ns = data.get("load_duration") or 0
    eval_duration_ns = data.get("eval_duration") or 0
    prompt_eval_duration_ns = data.get("prompt_eval_duration") or 0

    def ns_to_s(ns):
        return round((ns or 0) / 1e9, 3)

    tps = None
    if eval_duration_ns:
        tps = round(eval_count / (eval_duration_ns / 1e9), 2)
    elif elapsed > 0 and eval_count:
        tps = round(eval_count / elapsed, 2)

    return {
        "model": model,
        "elapsed_seconds": round(elapsed, 3),
        "eval_count": eval_count,
        "prompt_eval_count": prompt_eval_count,
        "tokens_per_second": tps,
        "load_duration_s": ns_to_s(load_duration_ns),
        "prompt_eval_duration_s": ns_to_s(prompt_eval_duration_ns),
        "eval_duration_s": ns_to_s(eval_duration_ns),
        "total_duration_s": ns_to_s(total_duration_ns) or round(elapsed, 3),
        "sample": (data.get("response") or "")[:240],
    }


def ollama_chat(base_url, model, messages, options=None, timeout=300):
    payload = {"model": model, "messages": messages, "stream": False, "options": options or {}}
    try:
        r = requests.post(_url(base_url, "/api/chat"), json=payload, timeout=timeout)
        r.raise_for_status()
        data = r.json()
        return data.get("message", {}).get("content", ""), {
            "total_duration": data.get("total_duration"),
            "prompt_eval_count": data.get("prompt_eval_count"),
            "eval_count": data.get("eval_count"),
            "load_duration": data.get("load_duration"),
            "eval_duration": data.get("eval_duration"),
            "prompt_eval_duration": data.get("prompt_eval_duration"),
        }
    except requests.RequestException as exc:
        detail = getattr(getattr(exc, "response", None), "text", "")
        raise ProviderError(f"Ollama request failed: {exc} {detail[:400]}") from exc


def openai_chat(api_key, model, messages, base_url="https://api.openai.com/v1", timeout=180):
    if not api_key:
        raise ProviderError("OpenAI API key is not configured.")
    try:
        r = requests.post(
            base_url.rstrip("/") + "/chat/completions",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={"model": model, "messages": messages},
            timeout=timeout,
        )
        r.raise_for_status()
        data = r.json()
        usage = data.get("usage", {})
        return data["choices"][0]["message"]["content"], usage
    except requests.RequestException as exc:
        detail = getattr(getattr(exc, "response", None), "text", "")
        raise ProviderError(f"OpenAI request failed: {exc} {detail[:400]}") from exc


def probe_endpoint(base_url, timeout=4):
    """Quick health probe for an Ollama endpoint."""
    t0 = time.perf_counter()
    try:
        r = requests.get(_url(base_url, "/api/tags"), timeout=timeout)
        r.raise_for_status()
        models = r.json().get("models", [])
        return {
            "ok": True,
            "latency_ms": round((time.perf_counter() - t0) * 1000),
            "model_count": len(models),
            "url": base_url,
        }
    except requests.RequestException as exc:
        return {
            "ok": False,
            "latency_ms": round((time.perf_counter() - t0) * 1000),
            "error": str(exc),
            "url": base_url,
        }
