"""Authoritative, evidence-based catalogue of priority Mars missions for G4-B.

Operational status and data availability are deliberately modelled as independent axes.
A mission's operational status is NEVER inferred from the age of an observation or from
the failure of an external endpoint.
"""

from __future__ import annotations

from .missions_models import MissionInstrument, MissionRecord, MissionResourceLink

CATALOGUE_VERIFIED_DATE = "2026-12-30"

MISSIONS_DISCLAIMER = (
    "MARSIGHT aggregates publicly released Mars mission metadata and delayed browse observations. "
    "It provides NO live spacecraft telemetry, NO real-time camera feeds, and NO mission-control "
    "capabilities. Operational status is recorded separately from observation-feed availability."
)

_RAW_IMAGE_LIMITATIONS = [
    "Publicly released raw browse images are delayed (hours to days after acquisition) and NOT live spacecraft feeds.",
    "NASA's raw-image RSS feed omits verified Mars 2000 geographic lat/lon coordinates; observations are not plotted on MarsGlobe.",
    "Unprocessed EDR browse imagery may contain calibration artifacts, bad pixels, or unprojected distortions.",
    "date_taken_utc is often supplied without an explicit timezone suffix; raw values are preserved without assuming UTC offsets.",
]

MISSION_CATALOGUE: tuple[MissionRecord, ...] = (
    MissionRecord(
        mission_id="mars2020-perseverance",
        name="Mars 2020 / Perseverance",
        spacecraft_name="Perseverance Rover",
        operator="NASA / JPL",
        mission_type="rover",
        description=(
            "Astrobiology and sample-caching rover exploring Jezero Crater and its ancient delta/rim "
            "deposits. Public raw browse images are indexed via NASA/JPL's unauthenticated RSS JSON feed."
        ),
        launch_date="2020-07-30",
        arrival_date="2021-02-18",
        end_date=None,
        location_label="Jezero Crater",
        operational_status="extended_mission",
        operational_status_note=(
            "Active extended science operations in Jezero Crater (verified 2026-12-30 against NASA mission reporting; "
            "exceeded 45 km traverse distance in October 2026)."
        ),
        status_verification_date=CATALOGUE_VERIFIED_DATE,
        status_source_url="https://science.nasa.gov/blogs/perseverance-mars-rover/2026/10/12/nasas-perseverance-sets-off-world-record-for-total-distance-driven/",
        official_url="https://science.nasa.gov/mission/mars-2020-perseverance/",
        data_portal_url="https://mars.nasa.gov/mars2020/multimedia/raw-images/",
        observation_feed_supported=True,
        observation_source_id="nasa_jpl_mars2020_raw_images",
        data_availability="unknown",
        data_freshness="delayed",
        freshness_note=(
            "Publicly released raw browse images typically arrive with downlink and processing delay; "
            "NOT a live camera stream. Acquisition and receipt timestamps are displayed separately."
        ),
        marsight_catalogue_collection="mro_hirise_socet_dtms",
        instruments=[
            MissionInstrument(
                code="FRONT_HAZCAM_LEFT_A",
                name="Front Left Hazard Avoidance Camera A",
                category="engineering_camera",
                description="Stereo hazard avoidance imaging mounted on the rover front chassis.",
            ),
            MissionInstrument(
                code="REAR_HAZCAM_LEFT_A",
                name="Rear Left Hazard Avoidance Camera A",
                category="engineering_camera",
                description="Stereo hazard avoidance imaging facing aft.",
            ),
            MissionInstrument(
                code="NAVCAM_LEFT",
                name="Left Navigation Camera",
                category="engineering_camera",
                description="Color stereo mast navigation imaging for driving and target context.",
            ),
            MissionInstrument(
                code="MCZ_LEFT",
                name="Mastcam-Z Left",
                category="science_camera",
                description="Zoomable multispectral stereoscopic science camera on the remote-sensing mast.",
            ),
            MissionInstrument(
                code="MCZ_RIGHT",
                name="Mastcam-Z Right",
                category="science_camera",
                description="Right eye of Mastcam-Z stereo science camera pair.",
            ),
            MissionInstrument(
                code="SHERLOC_WATSON",
                name="WATSON (SHERLOC arm camera)",
                category="microscopic_camera",
                description="Color close-up camera on the robotic arm turret for rock texture imaging.",
            ),
            MissionInstrument(
                code="PIXL_MCC",
                name="PIXL Micro Context Camera",
                category="microscopic_camera",
                description="Context imaging aligned with PIXL X-ray lithochemistry measurements.",
            ),
            MissionInstrument(
                code="SUPERCAM_RMI",
                name="SuperCam Remote Micro-Imager",
                category="science_camera",
                description="High-resolution telescopic context imager supporting laser spectroscopy.",
            ),
        ],
        resources=[
            MissionResourceLink(label="Official Mars 2020 Portal", url="https://science.nasa.gov/mission/mars-2020-perseverance/", resource_kind="official_site"),
            MissionResourceLink(label="Perseverance Raw Images", url="https://mars.nasa.gov/mars2020/multimedia/raw-images/", resource_kind="raw_images"),
            MissionResourceLink(label="PDS Geosciences Node", url="https://pds-geosciences.wustl.edu/missions/mars2020/", resource_kind="pds_archive"),
        ],
        limitations=list(_RAW_IMAGE_LIMITATIONS),
        attribution="NASA/JPL-Caltech",
    ),
    MissionRecord(
        mission_id="msl-curiosity",
        name="Mars Science Laboratory / Curiosity",
        spacecraft_name="Curiosity Rover",
        operator="NASA / JPL",
        mission_type="rover",
        description=(
            "Long-duration geochemistry and habitability rover ascending Aeolis Mons (Mount Sharp) in "
            "Gale Crater. Public raw browse images are indexed via NASA/JPL's unauthenticated RSS JSON feed."
        ),
        launch_date="2011-11-26",
        arrival_date="2012-08-06",
        end_date=None,
        location_label="Gale Crater / Mount Sharp",
        operational_status="extended_mission",
        operational_status_note=(
            "Active extended science operations on Mount Sharp (verified 2026-12-30 against NASA reporting; "
            "longest-operating Mars surface mission at >5,112 sols)."
        ),
        status_verification_date=CATALOGUE_VERIFIED_DATE,
        status_source_url="https://science.nasa.gov/blog/curiosity-blog-sols-5111-5124-rover-joyed-this-holiday-season-on-mars/",
        official_url="https://science.nasa.gov/mission/msl-curiosity/",
        data_portal_url="https://mars.nasa.gov/msl/multimedia/raw-images/",
        observation_feed_supported=True,
        observation_source_id="nasa_jpl_msl_raw_images",
        data_availability="unknown",
        data_freshness="delayed",
        freshness_note=(
            "Publicly released raw browse images arrive with downlink and release delay; "
            "NOT a live camera stream."
        ),
        marsight_catalogue_collection="mro_hirise_socet_dtms",
        instruments=[
            MissionInstrument(
                code="NAV_RIGHT_B",
                name="Right Navigation Camera B",
                category="engineering_camera",
                description="Redundant mast-mounted navigation camera pair used for traverse planning.",
            ),
            MissionInstrument(
                code="NAV_LEFT_B",
                name="Left Navigation Camera B",
                category="engineering_camera",
                description="Left eye of Curiosity's Navcam B stereo pair.",
            ),
            MissionInstrument(
                code="FHAZ_RIGHT_B",
                name="Front Right Hazard Avoidance Camera B",
                category="engineering_camera",
                description="Chassis-mounted forward hazard avoidance camera.",
            ),
            MissionInstrument(
                code="RHAZ_RIGHT_B",
                name="Rear Right Hazard Avoidance Camera B",
                category="engineering_camera",
                description="Chassis-mounted aft hazard avoidance camera.",
            ),
            MissionInstrument(
                code="MAST",
                name="Mastcam",
                category="science_camera",
                description="Dual-lens multispectral color science cameras (34 mm & 100 mm).",
            ),
            MissionInstrument(
                code="MAHLI",
                name="Mars Hand Lens Imager",
                category="microscopic_camera",
                description="Focus-adjustable color close-up camera on the robotic arm.",
            ),
            MissionInstrument(
                code="CHEMCAM_RMI",
                name="ChemCam Remote Micro-Imager",
                category="science_camera",
                description="High-resolution monochrome imager providing context for LIBS targets.",
            ),
            MissionInstrument(
                code="MARDI",
                name="Mars Descent Imager",
                category="context_camera",
                description="Downward-facing color imager (primarily acquired during landing).",
            ),
        ],
        resources=[
            MissionResourceLink(label="Official MSL Portal", url="https://science.nasa.gov/mission/msl-curiosity/", resource_kind="official_site"),
            MissionResourceLink(label="Curiosity Raw Images", url="https://mars.nasa.gov/msl/multimedia/raw-images/", resource_kind="raw_images"),
            MissionResourceLink(label="PDS Geosciences Node", url="https://pds-geosciences.wustl.edu/missions/msl/", resource_kind="pds_archive"),
        ],
        limitations=list(_RAW_IMAGE_LIMITATIONS),
        attribution="NASA/JPL-Caltech",
    ),
    MissionRecord(
        mission_id="mro",
        name="Mars Reconnaissance Orbiter (MRO)",
        spacecraft_name="MRO Orbiter",
        operator="NASA / JPL",
        mission_type="orbiter",
        description=(
            "High-resolution orbital imaging, subsurface radar, and primary telecommunications relay "
            "orbiter. Controlled HiRISE/CTX DTMs are discoverable inside MARSIGHT's Resource Catalogue via USGS STAC."
        ),
        launch_date="2005-08-12",
        arrival_date="2006-03-10",
        end_date=None,
        location_label="Low Mars Orbit (sun-synchronous)",
        operational_status="extended_mission",
        operational_status_note=(
            "Active extended science and surface-relay operations (verified 2026-12-30). "
            "NASA's MRO mission page lists status as Active Mission with duration 2006 - ongoing "
            "(no exact future end date stated). Supporting Photojournal entry documents HiRISE "
            "imaging captured on 2026-06-13 (published 2026-06-24)."
        ),
        status_verification_date=CATALOGUE_VERIFIED_DATE,
        status_source_url="https://science.nasa.gov/mission/mars-reconnaissance-orbiter/",
        official_url="https://science.nasa.gov/mission/mars-reconnaissance-orbiter/",
        data_portal_url="https://stac.astrogeology.usgs.gov/api/collections/mro_hirise_socet_dtms",
        observation_feed_supported=False,
        observation_source_id="usgs_stac_mro_catalogue",
        data_availability="unsupported",
        data_freshness="archive",
        freshness_note=(
            "No direct live observation feed is integrated in G4-B. Controlled orbital DTMs and optical "
            "footprints are queried on demand via MARSIGHT's Resource Catalogue (USGS Astrogeology STAC)."
        ),
        marsight_catalogue_collection="mro_hirise_socet_dtms",
        instruments=[
            MissionInstrument(code="HiRISE", name="High Resolution Imaging Science Experiment", category="orbital_imager", description="Sub-metre color imaging and stereo DTMs."),
            MissionInstrument(code="CTX", name="Context Camera", category="orbital_imager", description="~6 m/pixel regional context imaging and ASP DTMs."),
            MissionInstrument(code="CRISM", name="Compact Reconnaissance Imaging Spectrometer for Mars", category="spectrometer", description="Mineralogy imaging spectrometer (cubes NOT ingested in MARSIGHT)."),
            MissionInstrument(code="SHARAD", name="Shallow Radar", category="radar", description="Subsurface sounding radar."),
            MissionInstrument(code="MCS", name="Mars Climate Sounder", category="atmospheric", description="Atmospheric temperature, dust, and water-vapor limb profiler."),
        ],
        resources=[
            MissionResourceLink(label="NASA MRO Mission Page", url="https://science.nasa.gov/mission/mars-reconnaissance-orbiter/", resource_kind="official_site"),
            MissionResourceLink(label="Recent HiRISE Imaging (2026-06-13)", url="https://science.nasa.gov/photojournal/nasas-hirise-captures-perseverance-marking-a-milestone-on-mars/", resource_kind="status_source"),
            MissionResourceLink(label="USGS STAC HiRISE DTMs", url="https://stac.astrogeology.usgs.gov/api/collections/mro_hirise_socet_dtms", resource_kind="stac_collection"),
            MissionResourceLink(label="PDS Imaging Node", url="https://pds-imaging.jpl.nasa.gov/", resource_kind="pds_archive"),
        ],
        limitations=[
            "Direct live MRO downlink feed is not publicly exposed as an unauthenticated observation API.",
            "Use MARSIGHT Resource Catalogue for controlled archival HiRISE and CTX DTMs.",
        ],
        attribution="NASA/JPL-Caltech/University of Arizona/USGS Astrogeology",
    ),
    MissionRecord(
        mission_id="mars-express",
        name="Mars Express",
        spacecraft_name="Mars Express Orbiter",
        operator="ESA",
        mission_type="orbiter",
        description=(
            "European Space Agency orbiter conducting global high-resolution stereo imaging, mineralogy, "
            "subsurface sounding, and atmospheric science. Extended through December 2031 by ESA Council."
        ),
        launch_date="2003-06-02",
        arrival_date="2003-12-25",
        end_date=None,
        location_label="Elliptical Polar Mars Orbit",
        operational_status="extended_mission",
        operational_status_note=(
            "Active extended mission; at its 353rd meeting on 16–17 December 2026, the ESA Council "
            "approved the signature of an ESA–NASA cooperation extension covering Mars Express until "
            "December 2031 (source published 17 December 2026; verified 2026-12-30)."
        ),
        status_verification_date=CATALOGUE_VERIFIED_DATE,
        status_source_url="https://www.esa.int/articles/key-outcomes-of-the-353rd-esa-council-meeting",
        official_url="https://www.esa.int/missions/about-us/directorates/science/mars-express",
        data_portal_url="https://archives.esac.esa.int/psa/",
        observation_feed_supported=False,
        observation_source_id=None,
        data_availability="unsupported",
        data_freshness="archive",
        freshness_note=(
            "No automated unauthenticated JSON observation feed is integrated for Mars Express in G4-B. "
            "Archival observations are accessible directly through ESA's Planetary Science Archive (PSA)."
        ),
        marsight_catalogue_collection=None,
        instruments=[
            MissionInstrument(code="HRSC", name="High Resolution Stereo Camera", category="orbital_imager", description="Color stereo imaging and regional DTMs."),
            MissionInstrument(code="OMEGA", name="Visible & Infrared Mineralogical Mapping Spectrometer", category="spectrometer", description="Global mineralogical mapping."),
            MissionInstrument(code="MARSIS", name="Mars Advanced Radar for Subsurface and Ionosphere Sounding", category="radar", description="Deep subsurface and ionospheric radar."),
            MissionInstrument(code="PFS", name="Planetary Fourier Spectrometer", category="atmospheric", description="Atmospheric composition and temperature sounding."),
        ],
        resources=[
            MissionResourceLink(label="ESA Mars Express", url="https://www.esa.int/missions/about-us/directorates/science/mars-express", resource_kind="official_site"),
            MissionResourceLink(label="ESA Planetary Science Archive", url="https://archives.esac.esa.int/psa/", resource_kind="pds_archive"),
            MissionResourceLink(label="NASA Science Overview", url="https://science.nasa.gov/mission/mars-express/", resource_kind="status_source"),
        ],
        limitations=[
            "Automated Mars Express observation ingestion is deferred (no verified unauthenticated JSON feed).",
            "Catalogue entry preserves official links and operational status only.",
        ],
        attribution="ESA / DLR / FU Berlin",
    ),
    MissionRecord(
        mission_id="mars-odyssey",
        name="2001 Mars Odyssey",
        spacecraft_name="Mars Odyssey Orbiter",
        operator="NASA / JPL",
        mission_type="orbiter",
        description=(
            "Longest-serving Mars orbiter (over 25 years in orbit). Mapped thermal emission, hydrogen/ice "
            "distributions, and served as a rover relay before propellant exhaustion concluded operations."
        ),
        launch_date="2001-04-07",
        arrival_date="2001-10-24",
        end_date="2026-12-07",
        location_label="Former Science Orbit (mission ended)",
        operational_status="ended",
        operational_status_note=(
            "Mission officially ended December 7, 2026 after hydrazine propellant exhaustion following "
            "reaction wheel degradation (verified 2026-12-30 against NASA reporting)."
        ),
        status_verification_date=CATALOGUE_VERIFIED_DATE,
        status_source_url="https://science.nasa.gov/blogs/mars/2026/12/08/nasas-2001-mars-odyssey-ceases-operations-perseverance-returns-to-science/",
        official_url="https://science.nasa.gov/mission/odyssey/",
        data_portal_url="https://pds-geosciences.wustl.edu/missions/odyssey/",
        observation_feed_supported=False,
        observation_source_id="usgs_stac_themis_archive",
        data_availability="unsupported",
        data_freshness="historical",
        freshness_note=(
            "Mission ended 2026-12-07. Historical controlled THEMIS mosaics remain discoverable as opt-in "
            "archival products via MARSIGHT's Resource Catalogue (no live observations)."
        ),
        marsight_catalogue_collection="mo_themis_controlled_mosaics",
        instruments=[
            MissionInstrument(code="THEMIS", name="Thermal Emission Imaging System", category="thermal_imager", description="Visible and infrared global mosaics (non-DTM qualitative thermal/NIR imagery)."),
            MissionInstrument(code="GRS", name="Gamma Ray Spectrometer", category="spectrometer", description="Elemental and subsurface water-ice mapping."),
        ],
        resources=[
            MissionResourceLink(label="NASA Mars Odyssey", url="https://science.nasa.gov/mission/odyssey/", resource_kind="official_site"),
            MissionResourceLink(label="PDS Geosciences Archive", url="https://pds-geosciences.wustl.edu/missions/odyssey/", resource_kind="pds_archive"),
            MissionResourceLink(label="USGS STAC THEMIS Mosaics", url="https://stac.astrogeology.usgs.gov/api/collections/mo_themis_controlled_mosaics", resource_kind="stac_collection"),
        ],
        limitations=[
            "Mission ended 2026-12-07 — archive/historical datasets only.",
            "THEMIS controlled mosaics are qualitative imagery products, NOT elevation DTMs or quantitative temperatures.",
        ],
        attribution="NASA/JPL-Caltech/ASU/USGS Astrogeology",
    ),
    MissionRecord(
        mission_id="maven",
        name="MAVEN",
        spacecraft_name="MAVEN Orbiter",
        operator="NASA / GSFC & LASP",
        mission_type="orbiter",
        description=(
            "Mars Atmosphere and Volatile EvolutioN orbiter that studied upper-atmospheric loss to space "
            "and served as a communications relay for over 11 years."
        ),
        launch_date="2013-11-18",
        arrival_date="2014-09-21",
        end_date="2026-06-03",
        location_label="Former Elliptical Mars Orbit (mission ended)",
        operational_status="ended",
        operational_status_note=(
            "Last contact December 6, 2025; NASA officially ended the mission June 3, 2026 after DSN "
            "recovery attempts did not re-establish contact (verified 2026-12-30 against NASA reporting)."
        ),
        status_verification_date=CATALOGUE_VERIFIED_DATE,
        status_source_url="https://science.nasa.gov/mission/maven/",
        official_url="https://science.nasa.gov/mission/maven/",
        data_portal_url="https://pds-atmospheres.nmsu.edu/data_and_services/atmospheres_data/MAVEN/maven_main.html",
        observation_feed_supported=False,
        observation_source_id=None,
        data_availability="unsupported",
        data_freshness="historical",
        freshness_note=(
            "Mission ended 2026-06-03 (last contact 2025-12-06). Archival atmospheric datasets remain "
            "accessible via NASA PDS Atmospheres Node (no automated live feed)."
        ),
        marsight_catalogue_collection=None,
        instruments=[
            MissionInstrument(code="IUVS", name="Imaging Ultraviolet Spectrograph", category="atmospheric", description="Far/mid-ultraviolet upper-atmosphere imaging spectroscopy."),
            MissionInstrument(code="NGIMS", name="Neutral Gas and Ion Mass Spectrometer", category="atmospheric", description="In-situ composition of upper neutral atmosphere and ions."),
            MissionInstrument(code="MAG", name="Magnetometer", category="plasma", description="Crustal and induced solar-wind magnetic field measurements."),
        ],
        resources=[
            MissionResourceLink(label="NASA MAVEN Mission Page", url="https://science.nasa.gov/mission/maven/", resource_kind="official_site"),
            MissionResourceLink(label="PDS Atmospheres Archive", url="https://pds-atmospheres.nmsu.edu/data_and_services/atmospheres_data/MAVEN/maven_main.html", resource_kind="pds_archive"),
        ],
        limitations=[
            "Mission ended 2026-06-03 — historical archive only.",
            "Upper-atmospheric particle/spectra products are outside MARSIGHT's surface terrain engine.",
        ],
        attribution="NASA/GSFC/LASP/CU Boulder",
    ),
)

MISSION_BY_ID: dict[str, MissionRecord] = {m.mission_id: m for m in MISSION_CATALOGUE}
