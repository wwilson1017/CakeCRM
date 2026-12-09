"""Fake-stream contract tests for the (dormant) streaming surface — the highest
faithful-port risk. Covers the shared openai_compat path (openai / ollama /
together) and the Anthropic-native path, feeding a mock stream and asserting the
yielded event dicts. No network, SDKs never actually called."""

import pytest

# ── OpenAI-compatible fakes (openai/ollama/together share this path) ───────────


class _Fn:
    def __init__(self, name, arguments):
        self.name = name
        self.arguments = arguments


class _ToolDelta:
    def __init__(self, index, id=None, name=None, arguments=None):
        self.index = index
        self.id = id
        self.function = _Fn(name, arguments) if (name or arguments) else None


class _Delta:
    def __init__(self, content=None, tool_calls=None):
        self.content = content
        self.tool_calls = tool_calls


class _Choice:
    def __init__(self, delta, finish_reason=None):
        self.delta = delta
        self.finish_reason = finish_reason


class _Chunk:
    def __init__(self, delta, finish_reason=None):
        self.choices = [_Choice(delta, finish_reason)]


class _FakeStream:
    def __init__(self, chunks):
        self._chunks = chunks

    def __aiter__(self):
        async def gen():
            for c in self._chunks:
                yield c
        return gen()


class _Completions:
    def __init__(self, chunks):
        self._chunks = chunks

    async def create(self, **kwargs):
        self.kwargs = kwargs
        return _FakeStream(self._chunks)


class FakeOpenAIClient:
    def __init__(self, chunks):
        self.chat = type("_Chat", (), {"completions": _Completions(chunks)})()


@pytest.mark.asyncio
async def test_openai_compat_text_only():
    from providers.openai_compat import stream_openai_turn
    chunks = [_Chunk(_Delta(content="Hi")), _Chunk(_Delta(content=" there"))]
    client = FakeOpenAIClient(chunks)
    events = [e async for e in stream_openai_turn(client, "m", [], [], "sys")]
    kwargs = client.chat.completions.kwargs
    assert kwargs["max_tokens"] == 4096
    assert "max_completion_tokens" not in kwargs
    assert "".join(e["text"] for e in events if e["type"] == "text") == "Hi there"
    assert events[-1] == {"type": "_turn_complete", "tool_calls": [], "stop_reason": "stop"}


@pytest.mark.asyncio
@pytest.mark.parametrize("model", ["gpt-4o", "gpt-6", "o3-mini"])
async def test_openai_sends_max_completion_tokens(monkeypatch, model):
    import openai

    from providers.openai_provider import OpenAIProvider

    client = FakeOpenAIClient([])
    monkeypatch.setattr(openai, "AsyncOpenAI", lambda **kw: client)
    provider = OpenAIProvider(access_token="k", model=model)
    async for _ in provider.stream_turn([], [], "sys"):
        pass

    kwargs = client.chat.completions.kwargs
    assert kwargs["max_completion_tokens"] == 16384
    assert "max_tokens" not in kwargs


@pytest.mark.asyncio
@pytest.mark.parametrize('provider_kind', ['openai', 'compat'])
async def test_openai_length_finish_is_max_tokens(monkeypatch, provider_kind):
    """A reply cut at the output cap reaches the engine as max_tokens (#340)."""
    import openai

    from providers import openai_provider as op
    from providers.openai_compat import stream_openai_turn
    client = FakeOpenAIClient([_Chunk(_Delta(content="Half")), _Chunk(_Delta(), finish_reason="length")])
    if provider_kind == 'compat':
        stream = stream_openai_turn(client, "m", [], [], "sys")
    else:
        monkeypatch.setattr(openai, 'AsyncOpenAI', lambda **kw: client)
        stream = op.OpenAIProvider(access_token='k', model='m').stream_turn([], [], 'sys')
    events = [e async for e in stream]
    assert events[-1]["stop_reason"] == "max_tokens"


@pytest.mark.asyncio
async def test_openai_compat_tool_call_assembly():
    from providers.openai_compat import stream_openai_turn
    tool = {"name": "search", "description": "", "input_schema": {"type": "object", "properties": {}}}
    chunks = [
        _Chunk(_Delta(content="ok")),
        _Chunk(_Delta(tool_calls=[_ToolDelta(0, id="call_1", name="search")])),
        _Chunk(_Delta(tool_calls=[_ToolDelta(0, arguments='{"q": ')])),
        _Chunk(_Delta(tool_calls=[_ToolDelta(0, arguments='"hi"}')])),
    ]
    events = [e async for e in stream_openai_turn(FakeOpenAIClient(chunks), "m", [], [tool], "sys")]
    types = [e["type"] for e in events]
    assert "tool_start" in types and "tool_args" in types
    args_event = next(e for e in events if e["type"] == "tool_args")
    assert args_event["args"] == {"q": "hi"}
    assert events[-1]["stop_reason"] == "tool_use"


# ── Anthropic-native fakes ─────────────────────────────────────────────────────


class _CB:
    def __init__(self, type=None, id=None, name=None):
        if type is not None:
            self.type = type
        self.id = id
        self.name = name


class _TextDelta:
    def __init__(self, text):
        self.text = text


class _JsonDelta:
    def __init__(self, partial_json):
        self.partial_json = partial_json


class _E:
    def __init__(self, type, content_block=None, delta=None):
        self.type = type
        if content_block is not None:
            self.content_block = content_block
        if delta is not None:
            self.delta = delta


class _FinalMsg:
    stop_reason = "end_turn"
    usage = None

    def __init__(self, stop_reason="end_turn"):
        self.stop_reason = stop_reason


class _AnthStream:
    def __init__(self, events, final):
        self._events = events
        self._final = final

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    def __aiter__(self):
        async def gen():
            for e in self._events:
                yield e
        return gen()

    async def get_final_message(self):
        return self._final


class FakeAnthClient:
    def __init__(self, events, final):
        def stream(**kw):
            self.kwargs = kw
            return _AnthStream(events, final)

        self.messages = type("_M", (), {"stream": staticmethod(stream)})()


@pytest.mark.asyncio
async def test_anthropic_stream_text(monkeypatch):
    from providers import anthropic_provider as ap
    events = [
        _E("content_block_start", content_block=_CB(type="text")),
        _E("content_block_delta", delta=_TextDelta("Hello")),
        _E("content_block_stop"),
    ]
    monkeypatch.setattr(ap, "_get_client", lambda api_key="": FakeAnthClient(events, _FinalMsg("end_turn")))
    out = [e async for e in ap.AnthropicProvider(api_key="k").stream_turn(
        [{"role": "user", "content": "hi"}], [], "sys")]
    assert "".join(e["text"] for e in out if e["type"] == "text") == "Hello"
    assert out[-1]["type"] == "_turn_complete"
    assert out[-1]["stop_reason"] == "end_turn"


@pytest.mark.asyncio
async def test_anthropic_stream_tool_call(monkeypatch):
    from providers import anthropic_provider as ap
    events = [
        _E("content_block_start", content_block=_CB(type="tool_use", id="tu1", name="search")),
        _E("content_block_delta", delta=_JsonDelta('{"q":')),
        _E("content_block_delta", delta=_JsonDelta('"hi"}')),
        _E("content_block_stop"),
    ]
    monkeypatch.setattr(ap, "_get_client", lambda api_key="": FakeAnthClient(events, _FinalMsg("tool_use")))
    tool = {"name": "search", "description": "", "input_schema": {"type": "object", "properties": {}}}
    out = [e async for e in ap.AnthropicProvider(api_key="k").stream_turn(
        [{"role": "user", "content": "hi"}], [tool], "sys")]
    types = [e["type"] for e in out]
    assert "tool_start" in types and "tool_args" in types
    assert next(e for e in out if e["type"] == "tool_args")["args"] == {"q": "hi"}


@pytest.mark.parametrize('header', ['7', None, 'invalid'])
def test_rate_limit_event(header):
    from types import SimpleNamespace

    from providers.base import rate_limit_event

    err = Exception('limited')
    err.response = SimpleNamespace(headers={'retry-after': header})
    assert rate_limit_event('Qwen/Qwen3.5-7B', err) == {
        'type': 'error', 'error': 'Qwen3.5-7B is rate-limited. Please try again in a minute.',
        'rate_limited': True, 'retry_after': 7.0 if header == '7' else None,
    }
    assert rate_limit_event('model', Exception())['retry_after'] is None


@pytest.mark.asyncio
@pytest.mark.parametrize('provider_kind', ['anthropic', 'openai', 'compat'])
async def test_provider_rate_limit_names_model(monkeypatch, provider_kind):
    from types import SimpleNamespace

    import anthropic
    import httpx
    import openai

    from providers import anthropic_provider as ap, openai_provider as op
    from providers.openai_compat import stream_openai_turn

    sdk = anthropic if provider_kind == 'anthropic' else openai
    response = httpx.Response(429, headers={'retry-after': '7'}, request=httpx.Request('POST', 'https://example.com'))
    error = sdk.RateLimitError('limited', response=response, body=None)

    def fail(**kwargs):
        raise error

    async def async_fail(**kwargs):
        raise error

    if provider_kind == 'anthropic':
        monkeypatch.setattr(ap, '_get_client', lambda api_key="": SimpleNamespace(messages=SimpleNamespace(stream=fail)))
        stream = ap.AnthropicProvider(api_key='k', model='Qwen/Qwen3.5-7B').stream_turn([], [], 'sys')
    else:
        client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=async_fail)))
        if provider_kind == 'compat':
            stream = stream_openai_turn(client, 'Qwen/Qwen3.5-7B', [], [], 'sys')
        else:
            monkeypatch.setattr(openai, 'AsyncOpenAI', lambda **kw: client)
            stream = op.OpenAIProvider(access_token='k', model='Qwen/Qwen3.5-7B').stream_turn([], [], 'sys')
    events = [event async for event in stream]
    assert events[0] == {
        'type': 'error', 'error': 'Qwen3.5-7B is rate-limited. Please try again in a minute.',
        'rate_limited': True, 'retry_after': 7.0,
    }
    assert events[1]['stop_reason'] == 'error'


async def test_anthropic_photo_sdk_shape_and_cache(monkeypatch):
    from providers import anthropic_provider as ap

    client = FakeAnthClient([], _FinalMsg("end_turn"))
    monkeypatch.setattr(ap, "_get_client", lambda api_key="": client)
    content = [{"type": "image", "media_type": "image/png", "data": "cGhvdG8="}, {"type": "text", "text": "read"}]
    events = [e async for e in ap.AnthropicProvider().stream_turn([{"role": "user", "content": content}], [], "sys")]
    assert events[-1]["type"] == "_turn_complete"
    sent = client.kwargs["messages"][0]["content"]
    assert sent[0] == {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "cGhvdG8="}}
    assert sent[-1] == {"type": "text", "text": "read", "cache_control": {"type": "ephemeral"}}
    assert "cache_control" not in content[-1]


@pytest.mark.parametrize("kind", ["openai", "compat"])
async def test_openai_photo_sdk_shape(monkeypatch, kind):
    import openai

    from providers.openai_compat import stream_openai_turn
    from providers.openai_provider import OpenAIProvider

    client = FakeOpenAIClient([])
    content = [{"type": "image", "media_type": "image/png", "data": "cGhvdG8="}, {"type": "text", "text": "read"}]
    messages = [{"role": "user", "content": content}]
    monkeypatch.setattr(openai, "AsyncOpenAI", lambda **kw: client)
    stream = (OpenAIProvider("k").stream_turn(messages, [], "sys") if kind == "openai"
              else stream_openai_turn(client, "m", messages, [], "sys"))
    events = [e async for e in stream]
    assert events[-1]["type"] == "_turn_complete"
    assert client.chat.completions.kwargs["messages"][-1]["content"] == [
        {"type": "image_url", "image_url": {"url": "data:image/png;base64,cGhvdG8="}}, content[-1]]


async def test_google_photos_in_history_and_last_message(monkeypatch):
    import sys
    from types import ModuleType, SimpleNamespace

    from providers.google_provider import GoogleProvider

    captured = {}

    async def send(message, **kw):
        captured["message"] = message
        return _FakeStream([])

    def start_chat(**kw):
        captured.update(kw)
        return SimpleNamespace(send_message_async=send)

    fake = ModuleType("google.generativeai")
    fake.configure = lambda **kw: None
    fake.GenerativeModel = lambda **kw: SimpleNamespace(start_chat=start_chat)
    fake.protos = SimpleNamespace(Part=SimpleNamespace, Blob=SimpleNamespace, Content=SimpleNamespace)
    google = ModuleType("google")
    google.generativeai = fake
    monkeypatch.setitem(sys.modules, "google", google)
    monkeypatch.setitem(sys.modules, "google.generativeai", fake)
    provider = GoogleProvider()
    monkeypatch.setattr(provider, "_format_tools", lambda tools: [])
    content = [{"type": "image", "media_type": "image/png", "data": "cGhvdG8="}, {"type": "text", "text": "read"}]
    messages = [{"role": "user", "content": content}, {"role": "assistant", "content": "ok"}, {"role": "user", "content": content}]
    events = [e async for e in provider.stream_turn(messages, [], "sys")]
    assert events[-1]["stop_reason"] == "stop"
    for parts in (captured["history"][0].parts, captured["message"].parts):
        assert parts[0].inline_data.mime_type == "image/png"
        assert parts[0].inline_data.data == b"photo"
        assert parts[1].text == "read"
