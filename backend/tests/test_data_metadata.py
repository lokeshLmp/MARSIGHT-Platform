"""Offline unittest tests for G4-A.1 shared 5-axis scientific metadata, temporal invariants, and byte-bounded cache."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import unittest

from pydantic import ValidationError

from backend.science_api.data_metadata import (
    BoundedByteTtlCache,
    ScientificSourceMetadata,
    TemporalMetadata,
    build_horizons_metadata,
    build_mars24_metadata,
    build_themis_item_metadata,
)


class TestDataMetadata(unittest.TestCase):
    def test_temporal_single_verified_observation_instant_without_interval_is_valid(self) -> None:
        meta = TemporalMetadata(
            reference_kind="observation_time",
            authoritative_timestamp="2024-06-01T14:22:05Z",
            observation_start_utc=None,
            observation_end_utc=None,
        )
        self.assertEqual(meta.reference_kind, "observation_time")
        self.assertEqual(meta.authoritative_timestamp, "2024-06-01T14:22:05Z")

    def test_temporal_verified_observation_interval_is_valid(self) -> None:
        meta = TemporalMetadata(
            reference_kind="observation_time",
            authoritative_timestamp=None,
            observation_start_utc="2024-06-01T14:20:00Z",
            observation_end_utc="2024-06-01T14:25:00Z",
        )
        self.assertEqual(meta.observation_start_utc, "2024-06-01T14:20:00Z")
        self.assertEqual(meta.observation_end_utc, "2024-06-01T14:25:00Z")

    def test_temporal_observation_time_requires_at_least_one_observation_field(self) -> None:
        with self.assertRaises(ValidationError):
            TemporalMetadata(
                reference_kind="observation_time",
                authoritative_timestamp=None,
                observation_start_utc=None,
                observation_end_utc=None,
            )

    def test_temporal_catalogue_range_forbids_authoritative_and_observation_fields(self) -> None:
        ok = TemporalMetadata(
            reference_kind="catalogue_temporal_range",
            catalogue_range_start_raw="2021-10-01T00:00:00Z",
            catalogue_range_end_raw="2018-07-31T00:00:00Z",
            catalogue_updated_at="2023-03-01T03:40:24.870Z",
            retrieved_at=datetime(2026, 12, 29, 17, 11, 52, tzinfo=timezone.utc),
            anomaly="inverted_range",
        )
        self.assertIsNone(ok.authoritative_timestamp)
        self.assertIsNone(ok.observation_start_utc)
        self.assertIsNone(ok.observation_end_utc)

        with self.assertRaises(ValidationError):
            TemporalMetadata(
                reference_kind="catalogue_temporal_range",
                authoritative_timestamp="2021-10-01T00:00:00Z",
            )
        with self.assertRaises(ValidationError):
            TemporalMetadata(
                reference_kind="catalogue_temporal_range",
                observation_start_utc="2021-10-01T00:00:00Z",
            )

    def test_temporal_requested_epoch_invariants(self) -> None:
        meta = TemporalMetadata(
            reference_kind="requested_epoch",
            authoritative_timestamp="2026-12-29T12:00:00Z",
            requested_epoch_utc="2026-12-29T12:00:00Z",
        )
        self.assertEqual(meta.authoritative_timestamp, meta.requested_epoch_utc)

        with self.assertRaises(ValidationError):
            TemporalMetadata(
                reference_kind="requested_epoch",
                authoritative_timestamp="2026-12-29T12:01:00Z",
                requested_epoch_utc="2026-12-29T12:00:00Z",
            )
        with self.assertRaises(ValidationError):
            TemporalMetadata(
                reference_kind="requested_epoch",
                authoritative_timestamp="2026-12-29T12:00:00Z",
                requested_epoch_utc="2026-12-29T12:00:00Z",
                observation_start_utc="2026-12-29T12:00:00Z",
            )

    def test_temporal_publication_time_invariants(self) -> None:
        meta = TemporalMetadata(
            reference_kind="publication_time",
            authoritative_timestamp="2023-03-01T00:00:00Z",
            publication_time_utc="2023-03-01T00:00:00Z",
        )
        self.assertEqual(meta.publication_time_utc, "2023-03-01T00:00:00Z")

        with self.assertRaises(ValidationError):
            TemporalMetadata(
                reference_kind="publication_time",
                authoritative_timestamp="2023-03-02T00:00:00Z",
                publication_time_utc="2023-03-01T00:00:00Z",
            )

    def test_temporal_not_applicable_and_unknown_forbid_authoritative_timestamp(self) -> None:
        for kind in ("not_applicable", "unknown"):
            with self.assertRaises(ValidationError):
                TemporalMetadata(
                    reference_kind=kind,  # type: ignore[arg-type]
                    authoritative_timestamp="2026-12-29T12:00:00Z",
                )

    def test_extra_forbid_on_metadata_models(self) -> None:
        with self.assertRaises(ValidationError):
            TemporalMetadata(reference_kind="unknown", unexpected_field="nope")  # type: ignore[call-arg]

        meta = build_mars24_metadata("2026-12-29T12:00:00Z")
        dumped = meta.model_dump()
        dumped["extra_key"] = 123
        with self.assertRaises(ValidationError):
            ScientificSourceMetadata.model_validate(dumped)

    def test_mars24_metadata_separates_citation_from_upstream_license(self) -> None:
        meta = build_mars24_metadata("2026-12-29T12:00:00Z")
        self.assertEqual(meta.freshness_class, "not_applicable")
        self.assertEqual(meta.scientific_origin, "model_derived")
        self.assertEqual(meta.availability, "available")
        self.assertEqual(meta.retrieval_state, "local_computation")
        self.assertEqual(meta.temporal.reference_kind, "requested_epoch")
        self.assertIsNone(meta.temporal.retrieved_at)
        self.assertEqual(meta.license.verification_status, "not_stated")
        self.assertEqual(meta.license.verified_scope, "none")
        self.assertIsNone(meta.license.license_id)
        self.assertIn("Allison", meta.attribution)
        self.assertIn("McEwen", meta.attribution)
        self.assertIn("MIT", meta.license.repo_code_license_note or "")

    def test_themis_metadata_keeps_catalogue_and_retrieval_out_of_observation_fields(self) -> None:
        retrieved = datetime(2026, 12, 29, 17, 11, 52, tzinfo=timezone.utc)
        meta = build_themis_item_metadata(
            {
                "start_datetime": "2018-01-01T00:00:00Z",
                "end_datetime": "2019-01-01T00:00:00Z",
                "datetime": "2018-01-01T00:00:00Z",
                "updated": "2023-03-01T03:40:24.870Z",
                "license": "CC0-1.0",
            },
            retrieved,
        )
        self.assertEqual(meta.freshness_class, "unknown")
        self.assertEqual(meta.scientific_origin, "derived_from_observations")
        self.assertEqual(meta.availability, "available")
        self.assertIsNone(meta.temporal.observation_start_utc)
        self.assertIsNone(meta.temporal.observation_end_utc)
        self.assertIsNone(meta.temporal.authoritative_timestamp)
        self.assertEqual(meta.temporal.catalogue_range_start_raw, "2018-01-01T00:00:00Z")
        self.assertEqual(meta.temporal.catalogue_range_end_raw, "2019-01-01T00:00:00Z")
        self.assertEqual(meta.temporal.catalogue_updated_at, "2023-03-01T03:40:24.870Z")
        self.assertEqual(meta.temporal.retrieved_at, retrieved)

    def test_future_timestamp_skew_sets_partial_and_anomaly(self) -> None:
        retrieved = datetime(2026, 12, 29, 12, 0, 0, tzinfo=timezone.utc)
        meta = build_themis_item_metadata(
            {
                "start_datetime": "2018-01-01T00:00:00Z",
                "end_datetime": "2019-01-01T00:00:00Z",
                "updated": "2026-12-29T12:10:00Z",
                "license": "CC0-1.0",
            },
            retrieved,
        )
        self.assertEqual(meta.availability, "partial")
        self.assertEqual(meta.freshness_class, "unknown")
        self.assertEqual(meta.temporal.anomaly, "future_timestamp")

    def test_bounded_byte_ttl_cache_evicts_by_bytes_and_supports_stale_window(self) -> None:
        cache = BoundedByteTtlCache(max_entries=10, max_bytes=120)
        t0 = datetime(2026, 12, 29, 12, 0, tzinfo=timezone.utc)
        self.assertTrue(cache.set(("k1",), {"data": "a" * 40}, ttl_sec=10, max_stale_sec=100, retrieved_at=t0, now_monotonic=1.0))
        self.assertTrue(cache.set(("k2",), {"data": "b" * 40}, ttl_sec=10, max_stale_sec=100, retrieved_at=t0, now_monotonic=2.0))
        self.assertTrue(cache.set(("k3",), {"data": "c" * 40}, ttl_sec=10, max_stale_sec=100, retrieved_at=t0, now_monotonic=3.0))
        self.assertLessEqual(cache.stats()["bytes"], 120)
        self.assertIsNone(cache.get_fresh(("k1",), now_monotonic=4.0))
        self.assertFalse(cache.set(("big",), {"data": "x" * 200}, ttl_sec=10, max_stale_sec=100, retrieved_at=t0, now_monotonic=5.0))
        self.assertIsNotNone(cache.get_fresh(("k3",), now_monotonic=8.0))
        self.assertIsNone(cache.get_fresh(("k3",), now_monotonic=20.0))
        stale = cache.get_stale(("k3",), now_monotonic=20.0)
        self.assertIsNotNone(stale)
        assert stale is not None
        self.assertEqual(stale[2], t0)
        self.assertEqual(stale[3], 10.0)
        self.assertIsNone(cache.get_stale(("k3",), now_monotonic=150.0))

        hm = build_horizons_metadata(
            "2026-12-29T12:00:00Z",
            t0 + timedelta(minutes=2),
            retrieval_state="stale_fallback",
            is_stale_fallback=True,
        )
        self.assertEqual(hm.retrieval_state, "stale_fallback")
        self.assertEqual(hm.freshness_class, "not_applicable")
        self.assertEqual(hm.temporal.requested_epoch_utc, "2026-12-29T12:00:00Z")
        self.assertEqual(hm.temporal.retrieved_at, t0 + timedelta(minutes=2))

    def test_l1_placeholder_licenses_are_never_verified(self) -> None:
        retrieved = datetime(2026, 12, 29, 17, 11, 52, tzinfo=timezone.utc)
        base_props = {"start_datetime": "2018-01-01T00:00:00Z", "end_datetime": "2019-01-01T00:00:00Z"}

        for valid_lic in ("CC0-1.0", "CC-BY-4.0", "NASA Open Data"):
            meta = build_themis_item_metadata({**base_props, "license": valid_lic}, retrieved)
            self.assertEqual(meta.license.verification_status, "verified", valid_lic)
            self.assertEqual(meta.license.verified_scope, "item", valid_lic)
            self.assertEqual(meta.license.license_id, valid_lic, valid_lic)

        for unknown_lic in ("unknown", "UNKNOWN", "unverified"):
            meta = build_themis_item_metadata({**base_props, "license": unknown_lic}, retrieved)
            self.assertEqual(meta.license.verification_status, "unknown", unknown_lic)
            self.assertEqual(meta.license.verified_scope, "none", unknown_lic)
            self.assertIsNone(meta.license.license_id, unknown_lic)

        for ns_lic in ("tbd", "TBD", "none", "n/a", "N/A", "unspecified", "", None):
            props = dict(base_props)
            if ns_lic is not None:
                props["license"] = ns_lic
            meta = build_themis_item_metadata(props, retrieved)
            self.assertEqual(meta.license.verification_status, "not_stated", repr(ns_lic))
            self.assertEqual(meta.license.verified_scope, "none", repr(ns_lic))
            self.assertIsNone(meta.license.license_id, repr(ns_lic))

    def test_l3_created_and_updated_validated_independently(self) -> None:
        retrieved = datetime(2026, 12, 29, 17, 11, 52, tzinfo=timezone.utc)
        base = {"start_datetime": "2018-01-01T00:00:00Z", "end_datetime": "2019-01-01T00:00:00Z", "license": "CC0-1.0"}

        # Both valid & ordered
        both_ok = build_themis_item_metadata({**base, "created": "2023-03-01T00:00:00Z", "updated": "2023-03-02T00:00:00Z"}, retrieved)
        self.assertEqual(both_ok.availability, "available")
        self.assertIsNone(both_ok.temporal.anomaly)
        self.assertEqual(both_ok.validation_issues, [])

        # Created valid, updated invalid
        bad_upd = build_themis_item_metadata({**base, "created": "2023-03-01T00:00:00Z", "updated": "not-a-date"}, retrieved)
        self.assertEqual(bad_upd.availability, "partial")
        self.assertEqual(bad_upd.temporal.anomaly, "unparseable")
        self.assertTrue(any("updated=" in i for i in bad_upd.validation_issues))

        # Created invalid, updated valid (must NOT hide invalid created!)
        bad_cr = build_themis_item_metadata({**base, "created": "bad-created", "updated": "2023-03-02T00:00:00Z"}, retrieved)
        self.assertEqual(bad_cr.availability, "partial")
        self.assertEqual(bad_cr.temporal.anomaly, "unparseable")
        self.assertTrue(any("created=" in i for i in bad_cr.validation_issues))
        self.assertIsNone(bad_cr.temporal.observation_start_utc)
        self.assertIsNone(bad_cr.temporal.authoritative_timestamp)

        # Both invalid -> both reported deterministically
        both_bad = build_themis_item_metadata({**base, "created": "bad-c", "updated": "bad-u"}, retrieved)
        self.assertEqual(both_bad.availability, "partial")
        self.assertEqual(both_bad.temporal.anomaly, "unparseable")
        self.assertTrue(any("created=" in i for i in both_bad.validation_issues))
        self.assertTrue(any("updated=" in i for i in both_bad.validation_issues))

        # created > updated -> inverted_range flagged
        rev_meta = build_themis_item_metadata({**base, "created": "2024-01-01T00:00:00Z", "updated": "2023-01-01T00:00:00Z"}, retrieved)
        self.assertEqual(rev_meta.availability, "partial")
        self.assertEqual(rev_meta.temporal.anomaly, "inverted_range")
        self.assertTrue(any("updated_before_created" in i for i in rev_meta.validation_issues))

        # Created absent, updated absent, both absent -> remain available when range valid
        for extra in (
            {"updated": "2023-03-02T00:00:00Z"},
            {"created": "2023-03-01T00:00:00Z"},
            {},
        ):
            m = build_themis_item_metadata({**base, **extra}, retrieved)
            self.assertEqual(m.availability, "available")
            self.assertIsNone(m.temporal.observation_start_utc)
            self.assertIsNone(m.temporal.observation_end_utc)
            self.assertIsNone(m.temporal.authoritative_timestamp)


if __name__ == "__main__":
    unittest.main()
