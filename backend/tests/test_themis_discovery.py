"""Offline unittest tests for G4-A.3 mo_themis_controlled_mosaics STAC discovery."""

from __future__ import annotations

from datetime import datetime, timezone
import unittest

from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.security import reset_api_rate_limits
from backend.science_api.config import (
    ALL_DISCOVERY_COLLECTIONS,
    DEFAULT_ASSET_HOSTS,
    SUPPORTED_COLLECTIONS,
    THEMIS_MOSAIC_COLLECTION,
)
from backend.science_api.routers import get_stac_client
from backend.science_api.services import to_dataset_item
from backend.science_api.stac_client import StacUnavailable


def _mc29_feature(
    *,
    license_val: str | None = "CC0-1.0",
    start: str | None = "2021-10-01T00:00:00Z",
    end: str | None = "2018-07-31T00:00:00Z",
) -> dict:
    props: dict = {
        "title": "MC-29 Eridania Night IR Controlled Mosaic",
        "gsd": 100,
        "proj:epsg": None,
        "missions": ["Mars Odyssey"],
        "instruments": ["THEMIS"],
        "created": "2023-03-01T03:40:24.870Z",
        "updated": "2023-03-01T03:40:24.870Z",
    }
    if start is not None:
        props["start_datetime"] = start
    if end is not None:
        props["end_datetime"] = end
    if start is not None:
        props["datetime"] = start
    if license_val is not None:
        props["license"] = license_val
    return {
        "id": "mc29_eridania_nir",
        "bbox": [120.0, -65.0, 180.0, -30.0],
        "geometry": {
            "type": "Polygon",
            "coordinates": [[[120.0, -65.0], [180.0, -65.0], [180.0, -30.0], [120.0, -30.0], [120.0, -65.0]]],
        },
        "properties": props,
        "assets": {
            "image": {
                "title": "Controlled Mosaic COG",
                "type": "image/tiff; application=geotiff; profile=cloud-optimized",
                "roles": ["data", "overview"],
                "href": "https://astrogeo-ard.s3.us-west-2.amazonaws.com/mars/mo/themis/controlled_mosaics/mc29_eridania_nir/mc29_eridania_nir.tif",
            }
        },
    }


class _FakeStacClient:
    base_url = "https://stac.astrogeology.usgs.gov/api"

    def __init__(self, features: list[dict] | None = None, fail: bool = False) -> None:
        self.features = features or []
        self.fail = fail
        self.queried_collections: list[str] = []

    def item_url(self, collection: str, item_id: str) -> str:
        return f"{self.base_url}/collections/{collection}/items/{item_id}"

    def search(self, collection: str, bbox: list[float], limit: int, page: int = 1) -> dict:
        self.queried_collections.append(collection)
        if self.fail:
            raise StacUnavailable("simulated upstream outage")
        return {"features": self.features, "numberMatched": len(self.features)}


class TestThemisDiscovery(unittest.TestCase):
    def test_themis_mc29_inverted_dates_partial_and_item_license(self) -> None:
        retrieved = datetime(2026, 12, 29, 17, 11, 52, tzinfo=timezone.utc)
        item = to_dataset_item(
            _mc29_feature(),
            THEMIS_MOSAIC_COLLECTION,
            "https://stac.astrogeology.usgs.gov/api/collections/mo_themis_controlled_mosaics/items/mc29_eridania_nir",
            retrieved,
        )
        self.assertEqual(item.product_kind, "thermal_mosaic")
        self.assertFalse(item.has_dtm_asset)
        self.assertEqual(item.license, "CC0-1.0")
        self.assertIn("Mars Odyssey THEMIS", item.provenance.source_organisation)
        self.assertNotIn("MRO", item.provenance.source_organisation)
        self.assertNotIn("Reconnaissance Orbiter", item.provenance.source_organisation)

        sm = item.source_metadata
        self.assertIsNotNone(sm)
        assert sm is not None
        self.assertEqual(sm.availability, "partial")
        self.assertEqual(sm.freshness_class, "unknown")
        self.assertEqual(sm.scientific_origin, "derived_from_observations")
        self.assertEqual(sm.temporal.anomaly, "inverted_range")
        self.assertEqual(sm.temporal.catalogue_range_start_raw, "2021-10-01T00:00:00Z")
        self.assertEqual(sm.temporal.catalogue_range_end_raw, "2018-07-31T00:00:00Z")
        self.assertIsNone(sm.temporal.observation_start_utc)
        self.assertIsNone(sm.temporal.observation_end_utc)
        self.assertIsNone(sm.temporal.authoritative_timestamp)
        self.assertTrue(any("inverted" in issue for issue in sm.validation_issues))
        self.assertEqual(sm.license.license_id, "CC0-1.0")
        self.assertEqual(sm.license.verification_status, "verified")
        self.assertEqual(sm.license.verified_scope, "item")
        self.assertIsNone(sm.license.license_url)

    def test_themis_valid_ordered_range_still_has_unknown_freshness(self) -> None:
        retrieved = datetime(2026, 12, 29, 17, 11, 52, tzinfo=timezone.utc)
        item = to_dataset_item(
            _mc29_feature(start="2018-01-01T00:00:00Z", end="2020-01-01T00:00:00Z"),
            THEMIS_MOSAIC_COLLECTION,
            "https://stac.astrogeology.usgs.gov/api/collections/mo_themis_controlled_mosaics/items/mc29_eridania_nir",
            retrieved,
        )
        assert item.source_metadata is not None
        self.assertEqual(item.source_metadata.availability, "available")
        self.assertEqual(item.source_metadata.freshness_class, "unknown")
        self.assertIsNone(item.source_metadata.temporal.anomaly)
        self.assertEqual(item.source_metadata.validation_issues, [])

    def test_themis_missing_dates_and_missing_license_do_not_inherit(self) -> None:
        retrieved = datetime(2026, 12, 29, 17, 11, 52, tzinfo=timezone.utc)
        item = to_dataset_item(
            _mc29_feature(license_val=None, start=None, end=None),
            THEMIS_MOSAIC_COLLECTION,
            "https://stac.astrogeology.usgs.gov/api/collections/mo_themis_controlled_mosaics/items/mc29_eridania_nir",
            retrieved,
        )
        self.assertIsNone(item.license)
        sm = item.source_metadata
        assert sm is not None
        self.assertEqual(sm.availability, "partial")
        self.assertEqual(sm.freshness_class, "unknown")
        self.assertEqual(sm.temporal.reference_kind, "unknown")
        self.assertIsNone(sm.license.license_id)
        self.assertEqual(sm.license.verification_status, "not_stated")
        self.assertEqual(sm.license.verified_scope, "none")

    def test_themis_excluded_from_default_collections_and_allowlist_unchanged(self) -> None:
        self.assertNotIn(THEMIS_MOSAIC_COLLECTION, SUPPORTED_COLLECTIONS)
        self.assertNotIn(THEMIS_MOSAIC_COLLECTION, ALL_DISCOVERY_COLLECTIONS)
        self.assertEqual(DEFAULT_ASSET_HOSTS, ("astrogeo-ard.s3-us-west-2.amazonaws.com",))
        self.assertNotIn("astrogeo-ard.s3.us-west-2.amazonaws.com", DEFAULT_ASSET_HOSTS)

    def test_themis_opt_in_endpoint_and_dtm_metadata_rejection(self) -> None:
        reset_api_rate_limits()
        valid_sibling = _mc29_feature(start="2018-01-01T00:00:00Z", end="2020-01-01T00:00:00Z")
        valid_sibling["id"] = "mc01_mare_boreum_nir"
        fake = _FakeStacClient(features=[_mc29_feature(), valid_sibling])
        app.dependency_overrides[get_stac_client] = lambda: fake
        try:
            client = TestClient(app)
            r_all = client.get("/datasets?bbox=120,-65,180,-30&collection=all")
            self.assertEqual(r_all.status_code, 200)
            self.assertNotIn(THEMIS_MOSAIC_COLLECTION, fake.queried_collections)

            fake.queried_collections.clear()
            r_themis = client.get("/datasets?bbox=120,-65,180,-30&collection=themis_mosaic")
            self.assertEqual(r_themis.status_code, 200)
            self.assertEqual(fake.queried_collections, [THEMIS_MOSAIC_COLLECTION])
            body = r_themis.json()
            self.assertIn("Mars Odyssey THEMIS", body["provenance"]["source_organisation"])
            by_id = {it["item_id"]: it for it in body["items"]}
            self.assertEqual(by_id["mc29_eridania_nir"]["product_kind"], "thermal_mosaic")
            self.assertFalse(by_id["mc29_eridania_nir"]["has_dtm_asset"])
            self.assertEqual(by_id["mc29_eridania_nir"]["source_metadata"]["availability"], "partial")
            self.assertEqual(by_id["mc01_mare_boreum_nir"]["source_metadata"]["availability"], "available")

            r_dtm = client.get("/dtm/mc29_eridania_nir/metadata?collection=themis_mosaic")
            self.assertEqual(r_dtm.status_code, 422)

            app.dependency_overrides[get_stac_client] = lambda: _FakeStacClient(fail=True)
            r_fail = client.get("/datasets?bbox=120,-65,180,-30&collection=themis_mosaic")
            self.assertEqual(r_fail.status_code, 503)
        finally:
            app.dependency_overrides.pop(get_stac_client, None)


if __name__ == "__main__":
    unittest.main()
