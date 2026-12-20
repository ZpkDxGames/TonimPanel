"""Pure decision rules for the Bedrock pilot.

This module cannot fetch artifacts, persist state, stop a server, change a
release, or authorize an update. Observations must eventually come from a
trusted supervisor, not a user-supplied JSON document or the browser.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from enum import Enum, auto
import re


class Decision(Enum):
    KEEP_DISABLED = auto()
    DEFER = auto()
    ALLOW_OFFLINE_SWITCH = auto()
    REOPEN = auto()
    RESTORE_MATCHED_PAIR = auto()
    HOLD_FOR_OPERATOR = auto()


VERSION = re.compile(r"(?:0|[1-9][0-9]{0,8})(?:\.(?:0|[1-9][0-9]{0,8})){2,3}")
SHA256 = re.compile(r"[a-f0-9]{64}")
MAX_OBSERVATION_AGE = timedelta(seconds=15)


def version_key(value: str):
    if not isinstance(value,str) or not VERSION.fullmatch(value):
        return None
    parts = tuple(map(int, value.split(".")))
    return parts + (0,) * (4 - len(parts))


def valid_id(value: str) -> bool:
    return isinstance(value, str) and bool(SHA256.fullmatch(value))


def aware(value: datetime) -> bool:
    return isinstance(value, datetime) and value.utcoffset() is not None


def fresh(now: datetime, observed: datetime) -> bool:
    if not (aware(now) and aware(observed)):
        return False
    return timedelta(0) <= now - observed <= MAX_OBSERVATION_AGE


@dataclass(frozen=True)
class Candidate:
    version: str
    release_id: str
    stable: bool
    approved: bool
    files_verified: bool


@dataclass(frozen=True)
class OfflineCheckpoint:
    previous_release_id: str
    verified: bool
    consistent: bool
    valid_for_rollback: bool


@dataclass(frozen=True)
class Preflight:
    updates_enabled: bool
    window_open: bool
    update_lock_held: bool
    joins_blocked: bool
    online_count: int | None
    count_observed_at: datetime
    stop_requested_at: datetime
    cleanly_stopped: bool
    current_version: str
    current_release_id: str


def verified_transition(version: str, previous: str, build: Candidate,
                        checkpoint: OfflineCheckpoint | None) -> bool:
    old_version, new_version = version_key(version), version_key(build.version)
    return (
        old_version is not None and new_version is not None
        and new_version > old_version
        and build.stable is True and build.approved is True and build.files_verified is True
        and valid_id(previous) and valid_id(build.release_id) and previous != build.release_id
        and isinstance(checkpoint, OfflineCheckpoint)
        and checkpoint.verified is True and checkpoint.consistent is True
        and checkpoint.valid_for_rollback is True
        and checkpoint.previous_release_id == previous
    )


def before_switch(now: datetime, facts: Preflight, next_build: Candidate,
                  checkpoint: OfflineCheckpoint | None) -> Decision:
    if facts.updates_enabled is not True:
        return Decision.KEEP_DISABLED
    if not (
        verified_transition(facts.current_version, facts.current_release_id,
                            next_build, checkpoint)
        and facts.window_open is True and facts.update_lock_held is True
        and facts.joins_blocked is True
        and type(facts.online_count) is int and facts.online_count == 0
        and aware(now) and aware(facts.stop_requested_at)
        and facts.stop_requested_at <= now
        and fresh(facts.stop_requested_at, facts.count_observed_at)
        and facts.cleanly_stopped is True
    ):
        return Decision.DEFER
    return Decision.ALLOW_OFFLINE_SWITCH


@dataclass(frozen=True)
class Postflight:
    now: datetime
    observed_at: datetime
    joins_still_blocked: bool
    update_lock_held: bool
    same_supervised_process: bool
    ready: bool
    running_release_id: str
    advertised_version: str
    console_responds: bool
    previous_version: str
    switched_at: datetime
    # The journal must prove continuous lock ownership and join exclusion.
    exclusive_since_stop: bool


def after_switch(facts: Postflight, next_build: Candidate,
                 previous_release_id: str,
                 checkpoint: OfflineCheckpoint | None) -> Decision:
    if not (
        facts.joins_still_blocked is True and facts.update_lock_held is True
        and facts.exclusive_since_stop is True
        and verified_transition(facts.previous_version, previous_release_id,
                                next_build, checkpoint)
        and aware(facts.switched_at) and aware(facts.now)
        and facts.switched_at <= facts.now
    ):
        return Decision.HOLD_FOR_OPERATOR
    if (
        fresh(facts.now, facts.observed_at)
        and facts.switched_at <= facts.observed_at
        and facts.same_supervised_process is True
        and facts.ready is True and facts.console_responds is True
        and facts.running_release_id == next_build.release_id
        and facts.advertised_version == next_build.version
    ):
        return Decision.REOPEN
    # Advisory only. A transaction runner must first exhaust the readiness
    # deadline, recheck exclusion and stop the candidate before restoring.
    return Decision.RESTORE_MATCHED_PAIR
