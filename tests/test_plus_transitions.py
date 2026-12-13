"""Album Slideshow Plus: the device's Transition and Transition time settings.

The card plays transitions in the browser; the device only stores the
choice and publishes it on the camera, so a dashboard can change it.
"""
from __future__ import annotations

import asyncio
import types

from custom_components.album_slideshow_plus import camera, number, select
from custom_components.album_slideshow_plus.const import (
    DEFAULT_SLIDE_TRANSITION,
    DEFAULT_SLIDE_TRANSITION_MS,
    DOMAIN,
    SLIDE_TRANSITION_OPTIONS,
)
from custom_components.album_slideshow_plus.store import SlideshowStore


def _platform(module, store):
    added = []
    hass = types.SimpleNamespace(data={DOMAIN: {"e1": {
        "store": store, "coordinator": types.SimpleNamespace(provider="local_folder"),
    }}})
    entry = types.SimpleNamespace(entry_id="e1", title="Family Photos")
    asyncio.run(module.async_setup_entry(hass, entry, added.extend))
    return {entity._attr_unique_id: entity for entity in added}


def test_transition_settings_default_to_random_at_600_ms():
    store = SlideshowStore()
    assert store.slide_transition == DEFAULT_SLIDE_TRANSITION == "random"
    assert store.slide_transition_ms == DEFAULT_SLIDE_TRANSITION_MS == 600


def test_the_device_has_a_transition_select_with_every_effect():
    store = SlideshowStore()
    entities = _platform(select, store)
    # Not "e1_transition": that ID belonged to a long-removed entity that
    # setup deletes.
    assert "e1_transition" not in entities
    choice = entities["e1_slide_transition"]
    assert choice._attr_name == "Transition"
    assert choice.options == SLIDE_TRANSITION_OPTIONS
    assert choice.current_option == "random"
    notified = []
    store.add_listener(lambda: notified.append(True))
    asyncio.run(choice.async_select_option("circle"))
    assert store.slide_transition == "circle" and notified


def test_the_device_has_a_transition_time():
    store = SlideshowStore()
    entities = _platform(number, store)
    time = entities["e1_slide_transition_ms"]
    assert time._attr_name == "Transition time"
    assert time._attr_native_unit_of_measurement == "ms"
    assert (time._attr_native_min_value, time._attr_native_max_value) == (100, 5000)
    assert time.native_value == 600
    asyncio.run(time.async_set_native_value(99_999))
    assert store.slide_transition_ms == 5000


def test_the_camera_publishes_the_transition_for_the_card():
    from tests.test_camera_next_slide import _history_cam

    cam, _listener, store, items, _frames = _history_cam()
    store.slide_transition, store.slide_transition_ms = "flip", 1500
    attrs = cam._plus_attributes(items, items[2])
    assert attrs["transition"] == "flip"
    assert attrs["transition_duration_ms"] == 1500
