#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Locale support for the agent simulation platform.

Wire values (task status, gate verdict, state words, receipt outcomes) stay
stable and are not translated.  Only platform-generated prose goes through
this module; authored content (goals, conclusions, evidence text) is kept
as written.
"""
import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOCALES_DIR = Path(__file__).resolve().parent / "locales"
LANGS = ("zh", "en")
DEFAULT_LANG = "zh"
_CACHE = {}


def normalize_lang(value, default=DEFAULT_LANG):
    value = str(value or "").strip().lower()
    if value.startswith("en"):
        return "en"
    if value.startswith("zh"):
        return "zh"
    return default


def task_lang(task):
    """Language stored on a task; old records without the field are Chinese."""
    if not isinstance(task, dict):
        return DEFAULT_LANG
    return normalize_lang(task.get("language"))


def resolve_lang(task=None, request=None, default=None):
    """Precedence: explicit task language > request > WF_LANG > default zh."""
    if isinstance(task, dict) and task.get("language"):
        return normalize_lang(task.get("language"))
    if request:
        return normalize_lang(request)
    return normalize_lang(os.environ.get("WF_LANG") or default or DEFAULT_LANG)


def _catalog(lang):
    lang = normalize_lang(lang)
    if lang in _CACHE:
        return _CACHE[lang]
    path = LOCALES_DIR / f"{lang}.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = {}
    _CACHE[lang] = data
    return data


def t(key, lang=DEFAULT_LANG, **params):
    """Translate a platform message key.

    Missing English keys fall back to Chinese, then to the key itself.  This
    lets one locale be added incrementally without breaking the other.
    """
    lang = normalize_lang(lang)
    catalog = _catalog(lang)
    text = catalog.get(key)
    if text is None:
        text = _catalog(DEFAULT_LANG).get(key, key)
    try:
        return str(text).format(**params)
    except (KeyError, IndexError, ValueError):
        return str(text)


def has(key, lang=DEFAULT_LANG):
    return key in _catalog(lang)
