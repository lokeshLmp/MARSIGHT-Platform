"""Validation tests for deterministic NASA GISS Mars24 ephemeris module.

Test vectors are transcribed verbatim from:
https://www.giss.nasa.gov/tools/mars24/help/algorithm.html (Section II, Worked Examples).
"""

from __future__ import annotations

from datetime import datetime, timezone
import unittest

from backend.science_api.mars_ephemeris import compute_mars24_ephemeris, leap_seconds_for_utc


class Mars24EphemerisTests(unittest.TestCase):
    def test_nasa_giss_worked_example_2000_jan_06(self) -> None:
        # 2000-01-06 00:00:00 UTC, 0 deg W, 0 deg N
        dt = datetime(2000, 1, 6, 0, 0, 0, tzinfo=timezone.utc)
        res = compute_mars24_ephemeris(dt_utc=dt, lon_east_deg=0.0, lat_deg=0.0)

        self.assertAlmostEqual(res.julian_date_ut, 2451549.5, places=4)
        self.assertAlmostEqual(res.tt_minus_utc_sec, 64.184, places=3)
        self.assertAlmostEqual(res.julian_date_tt, 2451549.50074, places=5)
        self.assertAlmostEqual(res.delta_t_j2000_days, 4.50074, places=5)
        self.assertAlmostEqual(res.mean_anomaly_deg, 21.74558, places=4)
        self.assertAlmostEqual(res.fictitious_mean_sun_deg, 272.74566, places=4)
        self.assertAlmostEqual(res.perturbers_pbs_deg, 0.00142, places=4)
        self.assertAlmostEqual(res.equation_of_center_deg, 4.44193, places=4)
        self.assertAlmostEqual(res.ls_deg, 277.18758, places=3)
        self.assertAlmostEqual(res.eot_deg, -5.18774, places=3)
        self.assertAlmostEqual(res.eot_hours, -0.34585, places=4)
        self.assertAlmostEqual(res.mst_hours, 23.99425, places=4)
        self.assertEqual(res.mst_hms, "23:59:39")
        self.assertAlmostEqual(res.lmst_hours, 23.99425, places=4)
        self.assertAlmostEqual(res.ltst_hours, 23.64840, places=3)
        self.assertEqual(res.ltst_hms, "23:38:54")
        self.assertAlmostEqual(res.subsolar_lon_west_deg, 174.72600, places=2)
        self.assertAlmostEqual(res.solar_declination_deg, -25.22825, places=3)
        self.assertAlmostEqual(res.solar_zenith_deg, 154.26182, places=2)
        self.assertAlmostEqual(res.solar_azimuth_deg, 191.03905, places=2)
        self.assertEqual(res.sol_number, 44795)
        self.assertEqual(res.evidence_basis, "derived_deterministic_calculation")
        self.assertEqual(res.earth_mars_distance_status, "unavailable_not_computed")
        self.assertEqual(res.earth_mars_light_time_status, "unavailable_not_computed")

    def test_nasa_giss_worked_example_spirit_landing_midnight(self) -> None:
        # 2004-01-03 13:46:31 UTC, 184.702 deg W (= +175.298 deg E), -14.640 deg N
        dt = datetime(2004, 1, 3, 13, 46, 31, tzinfo=timezone.utc)
        res = compute_mars24_ephemeris(dt_utc=dt, lon_east_deg=175.298, lat_deg=-14.640)

        self.assertAlmostEqual(res.longitude_input_west_deg, 184.702, places=3)
        self.assertAlmostEqual(res.julian_date_ut, 2453008.07397, places=5)
        self.assertAlmostEqual(res.julian_date_tt, 2453008.07471, places=5)
        self.assertAlmostEqual(res.delta_t_j2000_days, 1463.07471, places=5)
        self.assertAlmostEqual(res.mean_anomaly_deg, 66.06858, places=4)
        self.assertAlmostEqual(res.fictitious_mean_sun_deg, 317.09457, places=4)
        self.assertAlmostEqual(res.perturbers_pbs_deg, 0.01614, places=4)
        self.assertAlmostEqual(res.equation_of_center_deg, 10.22959, places=4)
        self.assertAlmostEqual(res.ls_deg, 327.32416, places=3)
        self.assertAlmostEqual(res.eot_deg, -12.77553, places=3)
        self.assertAlmostEqual(res.eot_hours, -0.85170, places=4)
        self.assertAlmostEqual(res.mst_hours, 13.16537, places=4)
        self.assertEqual(res.mst_hms, "13:09:55")
        self.assertAlmostEqual(res.lmst_hours, 0.85190, places=3)
        self.assertAlmostEqual(res.ltst_hours, 0.00025, places=3)
        # 0.00025 h (~0.9 s) rounds to 00:00:01 (NASA GISS displays truncated 00:00:00).
        self.assertEqual(res.ltst_hms, "00:00:01")
        self.assertAlmostEqual(res.subsolar_lon_west_deg, 4.70500, places=2)
        self.assertAlmostEqual(res.solar_declination_deg, -13.42065, places=3)
        self.assertAlmostEqual(res.solar_zenith_deg, 151.93895, places=2)
        self.assertAlmostEqual(res.solar_azimuth_deg, 179.99383, places=1)

    def test_four_martian_seasons_and_declination_signs(self) -> None:
        # Roughly spaced across one Martian year (~687 Earth days) from 2024-01-01
        cases = [
            datetime(2024, 1, 1, tzinfo=timezone.utc),
            datetime(2024, 7, 1, tzinfo=timezone.utc),
            datetime(2024, 12, 15, tzinfo=timezone.utc),
            datetime(2025, 6, 15, tzinfo=timezone.utc),
        ]
        seen_seasons = set()
        for dt in cases:
            res = compute_mars24_ephemeris(dt_utc=dt, lon_east_deg=77.4509, lat_deg=18.4446)
            self.assertGreaterEqual(res.ls_deg, 0.0)
            self.assertLess(res.ls_deg, 360.0)
            seen_seasons.add(res.season_label)
            if 0.0 < res.ls_deg < 180.0:
                self.assertGreater(res.solar_declination_deg, 0.0)
            elif 180.0 < res.ls_deg < 360.0:
                self.assertLess(res.solar_declination_deg, 0.0)
        self.assertGreaterEqual(len(seen_seasons), 3)

    def test_east_west_longitude_sign_convention(self) -> None:
        dt = datetime(2021, 2, 18, 20, 55, 0, tzinfo=timezone.utc)
        # Jezero Crater: +77.4509 E == 282.5491 W
        res_pos = compute_mars24_ephemeris(dt_utc=dt, lon_east_deg=77.4509)
        self.assertAlmostEqual(res_pos.longitude_input_east_deg, 77.4509, places=4)
        self.assertAlmostEqual(res_pos.longitude_input_west_deg, 360.0 - 77.4509, places=4)
        self.assertAlmostEqual((res_pos.subsolar_lon_east_deg + res_pos.subsolar_lon_west_deg) % 360.0, 0.0, places=4)
        # West meridian (-90 E == 90 W) should be 6 Mars hours behind prime meridian
        res_w90 = compute_mars24_ephemeris(dt_utc=dt, lon_east_deg=-90.0)
        self.assertAlmostEqual((res_w90.mst_hours - res_w90.lmst_hours) % 24.0, 6.0, places=4)

    def test_leap_second_assumptions(self) -> None:
        s_pre, note_pre = leap_seconds_for_utc(datetime(1970, 1, 1, tzinfo=timezone.utc))
        self.assertEqual(s_pre, 10)
        self.assertIn("1972", note_pre)

        s_2000, _ = leap_seconds_for_utc(datetime(2000, 1, 6, tzinfo=timezone.utc))
        self.assertEqual(s_2000, 32)

        s_2017, _ = leap_seconds_for_utc(datetime(2026, 12, 22, tzinfo=timezone.utc))
        self.assertEqual(s_2017, 37)

        s_future, note_future = leap_seconds_for_utc(datetime(2035, 1, 1, tzinfo=timezone.utc))
        self.assertEqual(s_future, 37)
        self.assertIn("future unscheduled leap seconds", note_future)


if __name__ == "__main__":
    unittest.main()
