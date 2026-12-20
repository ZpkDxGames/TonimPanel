from dataclasses import replace
from datetime import datetime, timedelta, timezone
import unittest

from update_gate import (
    Candidate, OfflineCheckpoint, Preflight, Postflight, Decision,
    before_switch, after_switch,
)


NOW = datetime(2026, 12, 20, tzinfo=timezone.utc)
OLD, NEW = "a" * 64, "b" * 64
CANDIDATE = Candidate("1.26.10.1", NEW, True, True, True)
BACKUP = OfflineCheckpoint(OLD, True, True, True)
PREFLIGHT = Preflight(True, True, True, True, 0, NOW, NOW, True, "1.26.9.2", OLD)
POSTFLIGHT = Postflight(NOW, NOW, True, True, True, True, NEW, CANDIDATE.version, True,
                       PREFLIGHT.current_version, NOW, True)


class GateTest(unittest.TestCase):
    def test_disabled_even_when_ready(self):
        self.assertEqual(before_switch(NOW, replace(PREFLIGHT, updates_enabled=False),
                         CANDIDATE, BACKUP), Decision.KEEP_DISABLED)

    def test_fully_verified_stage(self):
        self.assertEqual(before_switch(NOW, PREFLIGHT, CANDIDATE, BACKUP),
                         Decision.ALLOW_OFFLINE_SWITCH)

    def test_never_interpret_missing_or_stale_count_as_empty(self):
        for changes in (dict(online_count=1), dict(online_count=None),
                        dict(online_count=False), dict(online_count=-1),
                        dict(count_observed_at=NOW-timedelta(seconds=16)),
                        dict(count_observed_at=NOW+timedelta(seconds=1)),
                        dict(count_observed_at=NOW.replace(tzinfo=None))):
            with self.subTest(changes=changes):
                self.assertEqual(before_switch(NOW, replace(PREFLIGHT, **changes),
                                 CANDIDATE, BACKUP), Decision.DEFER)

    def test_backup_can_finish_after_the_last_empty_sample(self):
        self.assertEqual(before_switch(NOW+timedelta(seconds=60), PREFLIGHT,
                         CANDIDATE, BACKUP), Decision.ALLOW_OFFLINE_SWITCH)
        self.assertEqual(before_switch(NOW, replace(PREFLIGHT,
                         stop_requested_at=NOW+timedelta(seconds=1)), CANDIDATE,
                         BACKUP), Decision.DEFER)

    def test_maintenance_and_exclusive_lifecycle(self):
        for key in ("window_open", "update_lock_held", "joins_blocked",
                    "cleanly_stopped"):
            with self.subTest(key=key):
                self.assertEqual(before_switch(NOW, replace(PREFLIGHT, **{key: False}),
                                 CANDIDATE, BACKUP), Decision.DEFER)

    def test_staged_only_and_forward_only(self):
        for changes in (dict(approved=False), dict(files_verified=False),
                        dict(stable=False), dict(version="1.26.10-preview"),
                        dict(version="1.26.9.2"), dict(version="1.26.8"),
                        dict(release_id="invalid"), dict(release_id=OLD)):
            with self.subTest(changes=changes):
                self.assertEqual(before_switch(NOW, PREFLIGHT,
                                 replace(CANDIDATE, **changes), BACKUP), Decision.DEFER)

    def test_requires_verified_consistent_matching_backup(self):
        for backup in (None, replace(BACKUP, verified=False),
                       replace(BACKUP, consistent=False),
                       replace(BACKUP, valid_for_rollback=False),
                       replace(BACKUP, previous_release_id=NEW)):
            with self.subTest(backup=backup):
                self.assertEqual(before_switch(NOW, PREFLIGHT, CANDIDATE, backup),
                                 Decision.DEFER)

    def test_reopen_only_after_right_build_is_ready(self):
        self.assertEqual(after_switch(POSTFLIGHT, CANDIDATE, OLD, BACKUP),
                         Decision.REOPEN)
        for changes in (dict(same_supervised_process=False), dict(ready=False),
                        dict(running_release_id=OLD), dict(console_responds=False),
                        dict(advertised_version="1.26.9.2"),
                        dict(observed_at=NOW-timedelta(seconds=16))):
            with self.subTest(changes=changes):
                self.assertEqual(after_switch(replace(POSTFLIGHT, **changes),
                                 CANDIDATE, OLD, BACKUP), Decision.RESTORE_MATCHED_PAIR)

    def test_hold_if_rollback_is_not_proven_or_joins_might_have_happened(self):
        failed = replace(POSTFLIGHT, ready=False)
        self.assertEqual(after_switch(failed, CANDIDATE, OLD, None),
                         Decision.HOLD_FOR_OPERATOR)
        self.assertEqual(after_switch(replace(failed, joins_still_blocked=False),
                         CANDIDATE, OLD, BACKUP), Decision.HOLD_FOR_OPERATOR)
        self.assertEqual(after_switch(replace(failed, update_lock_held=False),
                         CANDIDATE, OLD, BACKUP), Decision.HOLD_FOR_OPERATOR)


    def test_never_reopen_after_approval_or_evidence_loss(self):
        for changes in (dict(approved=False), dict(stable=False), dict(files_verified=False),
                        dict(version="preview"), dict(version="1.26.9.2"), dict(release_id=OLD)):
            build = replace(CANDIDATE, **changes)
            facts = replace(POSTFLIGHT, advertised_version=build.version,
                            running_release_id=build.release_id)
            with self.subTest(changes=changes):
                self.assertEqual(after_switch(facts, build, OLD, BACKUP),
                                 Decision.HOLD_FOR_OPERATOR)

    def test_reopen_requires_matching_checkpoint(self):
        for backup in (None, replace(BACKUP, verified=False), replace(BACKUP, consistent=False),
                       replace(BACKUP, previous_release_id=NEW), replace(BACKUP, valid_for_rollback=False)):
            self.assertEqual(after_switch(POSTFLIGHT, CANDIDATE, OLD, backup),
                             Decision.HOLD_FOR_OPERATOR)
        self.assertEqual(after_switch(POSTFLIGHT, CANDIDATE, NEW, BACKUP),
                         Decision.HOLD_FOR_OPERATOR)

    def test_pre_switch_observation_cannot_certify_new_process(self):
        early = replace(POSTFLIGHT, observed_at=NOW-timedelta(milliseconds=1))
        self.assertEqual(after_switch(early,CANDIDATE,OLD,BACKUP),
                         Decision.RESTORE_MATCHED_PAIR)
        for changes in (dict(exclusive_since_stop=False),dict(switched_at=NOW+timedelta(seconds=1)),
                        dict(switched_at=NOW.replace(tzinfo=None))):
            self.assertEqual(after_switch(replace(POSTFLIGHT, **changes), CANDIDATE, OLD, BACKUP),
                             Decision.HOLD_FOR_OPERATOR)

    def test_truthy_text_is_not_permission(self):
        self.assertEqual(before_switch(NOW,replace(PREFLIGHT,updates_enabled="false"),CANDIDATE,BACKUP),
                         Decision.KEEP_DISABLED)
        self.assertEqual(before_switch(NOW,PREFLIGHT,replace(CANDIDATE,approved=1),BACKUP),
                         Decision.DEFER)
        self.assertEqual(after_switch(replace(POSTFLIGHT,update_lock_held="yes"),CANDIDATE,OLD,BACKUP),
                         Decision.HOLD_FOR_OPERATOR)


if __name__ == "__main__":
    unittest.main()
