"""Server-side registry for explicitly approved local scientific rasters."""
from __future__ import annotations

from dataclasses import dataclass
import os
from pathlib import Path

import rasterio

HIRISE_PRODUCT_ID = "DTEPD_076532_0920_076203_0920_A01"
HIRISE_COLLECTION = "mro_hirise_socet_dtms"
HIRISE_RASTER_WIDTH = 2287
HIRISE_RASTER_HEIGHT = 4969
NODATA = -3.4028226550889045e38


@dataclass(frozen=True)
class RasterDataset:
    item_id: str
    path: Path
    collection: str
    instrument: str
    mission: str
    producer: str
    target: str
    region: str
    elevation_units: str
    vertical_datum: str
    resolution_m_per_pixel: float
    provenance: tuple[str, ...]


def get_registered_product_info(item_id: str) -> RasterDataset:
    """Return registry metadata for an approved product without requiring the raster file."""
    if item_id != HIRISE_PRODUCT_ID:
        raise KeyError("Unknown registered dataset")
    configured = os.environ.get("MARSIGHT_DTM_PATH", "").strip()
    path = Path(configured).expanduser() if configured else Path("")
    return RasterDataset(
        item_id=item_id, path=path, collection=HIRISE_COLLECTION,
        instrument="HiRISE", mission="Mars Reconnaissance Orbiter", producer="University of Arizona",
        target="Mars", region="South Polar residual cap", elevation_units="m",
        vertical_datum="Mars 2000 Datum; metres above the Martian equipotential surface",
        resolution_m_per_pixel=2.0,
        provenance=(
            "PDS product label for product identity, map scale, elevation units and vertical reference",
            "https://hirise-pds.lpl.arizona.edu/PDS/DTM/ESP/ORB_076500_076599/ESP_076532_0920_ESP_076203_0920/",
            "https://www.uahirise.org/dtm/dtm.php?ID=ESP_076532_0920",
        ),
    )


def list_registered_products() -> list[RasterDataset]:
    return [get_registered_product_info(HIRISE_PRODUCT_ID)]


def get_dataset(item_id: str) -> RasterDataset:
    info = get_registered_product_info(item_id)
    configured = os.environ.get("MARSIGHT_DTM_PATH", "").strip()
    if not configured:
        raise FileNotFoundError("The approved HiRISE DTM is not configured")
    path = Path(configured).expanduser()
    if not path.is_file():
        raise FileNotFoundError("The configured HiRISE DTM is unavailable")
    return RasterDataset(
        item_id=info.item_id, path=path, collection=info.collection,
        instrument=info.instrument, mission=info.mission, producer=info.producer,
        target=info.target, region=info.region, elevation_units=info.elevation_units,
        vertical_datum=info.vertical_datum, resolution_m_per_pixel=info.resolution_m_per_pixel,
        provenance=info.provenance,
    )


def raster_status(item_id: str = HIRISE_PRODUCT_ID) -> tuple[str, str]:
    """Check raster configuration and header validity without exposing filesystem paths."""
    try:
        ds = get_dataset(item_id)
        validate_raster(ds)
        return "ready", "Approved HiRISE raster configured and validated."
    except KeyError:
        return "unknown", "Product is not registered."
    except FileNotFoundError:
        configured = bool(os.environ.get("MARSIGHT_DTM_PATH", "").strip())
        if not configured:
            return "unconfigured", "MARSIGHT_DTM_PATH is not set on this host."
        return "unavailable", "Configured HiRISE raster file is not accessible on this host."
    except (ValueError, rasterio.errors.RasterioError, OSError):
        return "invalid", "Configured raster failed product validation checks."


def validate_raster(dataset: RasterDataset) -> None:
    """Reject a misconfigured file instead of labeling unrelated pixels as this product."""
    with rasterio.open(dataset.path) as src:
        expected = (HIRISE_RASTER_WIDTH, HIRISE_RASTER_HEIGHT)
        if (src.width, src.height) != expected or src.count != 1 or src.dtypes[0] != "float32":
            raise ValueError("Configured raster does not match the registered product dimensions and band type")
        if src.nodata is None or float(src.nodata) != NODATA:
            raise ValueError("Configured raster NoData does not match the registered product")
        if abs(float(src.res[0]) - 2.0) > 0.05 or abs(float(src.res[1]) - 2.0) > 0.05:
            raise ValueError("Configured raster pixel size does not match the registered product")
        crs_name = src.crs.to_wkt().lower() if src.crs else ""
        if not src.crs or not src.crs.is_projected or "mars" not in crs_name or "stereographic" not in crs_name:
            raise ValueError("Configured raster CRS does not match a projected Mars polar product")
