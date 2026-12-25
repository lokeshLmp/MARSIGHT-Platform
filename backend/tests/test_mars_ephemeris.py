"""Validation tests for deterministic NASA GISS Mars24 ephemeris module.

Test vectors are transcribed verbatim from:
https://www.giss.nasa.gov/tools/mars24/help/algorithm.html (Section II, Worked Examples).
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import re
import unittest

from backend.science_api.mars_ephemeris import (
    CLASSIFICATION_BASIS,
    DURATION_BASIS,
    GRAZING_HORIZON_THRESHOLD_DEG,
    MAX_REFINED_EXTREMA,
    REFINEMENT_INTERIOR_POINTS_PER_INTERVAL,
    REFINEMENT_STEP_MARS_SECONDS,
    REFINEMENT_SUBINTERVALS_PER_INTERVAL,
    SOL_BASE_GRID_POINTS,
    SOL_INTEGRATION_SUBSTEPS,
    _SOL_IN_EARTH_SECONDS,
    _compute_local_sol_number,
    _round_wrapped,
    analyze_sol_elevation_grid,
    compute_mars24_ephemeris,
    compute_mars24_sol_curve,
    group_grazing_extrema,
    is_near_horizon_extremum,
    leap_seconds_for_utc,
)

_UTC_ISO_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$")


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

    def test_sol_curve_local_sol_and_from_timestamp_contracts(self) -> None:
        ref = datetime(2024, 6, 15, 12, 30, 0, tzinfo=timezone.utc)
        curve_local = compute_mars24_sol_curve(dt_utc=ref, lon_east_deg=77.4509, lat_deg=18.4446, samples=49, mode="local_sol")
        self.assertEqual(curve_local.mode, "local_sol")
        self.assertEqual(curve_local.sample_count, 49)
        self.assertEqual(len(curve_local.samples), 49)
        self.assertEqual(curve_local.illumination.base_grid_substeps, SOL_INTEGRATION_SUBSTEPS)
        self.assertEqual(curve_local.illumination.base_grid_point_count, SOL_BASE_GRID_POINTS)
        self.assertEqual(curve_local.illumination.classification_basis, CLASSIFICATION_BASIS)
        self.assertEqual(curve_local.illumination.duration_basis, DURATION_BASIS)
        self.assertEqual(curve_local.illumination.illumination_regime, "mixed_diurnal_sampled")
        # Normal equatorial curve must not produce false grazing warnings from ordinary sunrise/sunset
        self.assertFalse(curve_local.illumination.grazing_horizon_risk)
        self.assertEqual(curve_local.illumination.grazing_extremum_count, 0)
        self.assertEqual(curve_local.illumination.grazing_refinement_status, "not_triggered")
        self.assertEqual(curve_local.illumination.grazing_additional_evaluations, 0)
        self.assertEqual(curve_local.earth_mars_distance_status, "unavailable_not_computed")
        self.assertEqual(curve_local.earth_mars_light_time_status, "unavailable_not_computed")

        # Closed LMST midnight-to-midnight boundary checks
        s0 = curve_local.samples[0]
        s_end = curve_local.samples[-1]
        self.assertEqual(s0.sol_progress_hours, 0.0)
        self.assertFalse(s0.is_sol_end_boundary)
        self.assertLess(min(s0.lmst_hours, 24.0 - s0.lmst_hours), 1e-3)
        self.assertEqual(s_end.sol_progress_hours, 24.0)
        self.assertTrue(s_end.is_sol_end_boundary)
        self.assertGreaterEqual(s_end.lmst_hours, 0.0)
        self.assertLess(s_end.lmst_hours, 24.0)
        self.assertEqual(s_end.local_sol_number, curve_local.local_sol_start_number + 1)
        self.assertRegex(curve_local.start_utc, _UTC_ISO_RE)
        self.assertRegex(curve_local.end_utc, _UTC_ISO_RE)

        # Every sample matches canonical Mars24 within tolerance
        for sample in (s0, curve_local.samples[24], s_end):
            parsed = datetime.fromisoformat(sample.timestamp_utc.replace("Z", "+00:00"))
            canonical = compute_mars24_ephemeris(dt_utc=parsed, lon_east_deg=77.4509, lat_deg=18.4446)
            self.assertAlmostEqual(sample.solar_elevation_deg, canonical.solar_elevation_deg, delta=1e-4)
            self.assertAlmostEqual(sample.lmst_hours, canonical.lmst_hours, delta=1e-4)
            self.assertAlmostEqual(sample.ltst_hours, canonical.ltst_hours, delta=1e-4)
            self.assertEqual(sample.sol_number, canonical.sol_number)
            self.assertRegex(sample.timestamp_utc, _UTC_ISO_RE)

        # from_timestamp mode anchors samples[0] exactly at reference_timestamp_utc
        curve_from = compute_mars24_sol_curve(dt_utc=ref, lon_east_deg=77.4509, lat_deg=18.4446, samples=25, mode="from_timestamp")
        self.assertEqual(curve_from.samples[0].timestamp_utc, curve_from.reference_timestamp_utc)
        self.assertEqual(curve_from.samples[-1].sol_progress_hours, 24.0)

        # Display sample count invariance of fixed-grid duration & classification
        durations = set()
        for n_samples in (2, 17, 49, 97):
            c = compute_mars24_sol_curve(dt_utc=ref, lon_east_deg=77.4509, lat_deg=18.4446, samples=n_samples, mode="local_sol")
            durations.add(c.illumination.estimated_sun_above_ellipsoid_mars_hours)
            self.assertEqual(c.illumination.illumination_regime, "mixed_diurnal_sampled")
        self.assertEqual(len(durations), 1)

    def test_grazing_extremum_predicate_and_plateau_grouping(self) -> None:
        self.assertEqual(GRAZING_HORIZON_THRESHOLD_DEG, 0.5)

        # Ordinary sunrise and sunset adjacent samples MUST NOT qualify
        self.assertFalse(is_near_horizon_extremum([-0.3, 0.2, 0.5], 1))
        self.assertFalse(is_near_horizon_extremum([0.5, 0.2, -0.3], 1))
        self.assertFalse(is_near_horizon_extremum([-0.5, -0.2, 0.3], 1))
        self.assertFalse(is_near_horizon_extremum([0.3, -0.2, -0.5], 1))

        # Exact zero rules (0.0 treated as non-positive)
        self.assertFalse(is_near_horizon_extremum([0.3, 0.0, -0.4], 1))
        self.assertTrue(is_near_horizon_extremum([-0.3, 0.0, -0.4], 1))
        self.assertFalse(is_near_horizon_extremum([0.3, 0.0, 0.4], 1))

        # True same-sign near-tangent extrema
        self.assertTrue(is_near_horizon_extremum([0.8, 0.2, 0.7], 1))
        self.assertTrue(is_near_horizon_extremum([-0.8, -0.2, -0.7], 1))

        # Boundary one-sided rules
        self.assertTrue(is_near_horizon_extremum([0.2, 0.6, 1.0], 0))
        self.assertFalse(is_near_horizon_extremum([0.2, -0.3, -0.8], 0))
        self.assertTrue(is_near_horizon_extremum([-1.0, -0.6, -0.2], 2))
        self.assertFalse(is_near_horizon_extremum([0.8, 0.3, -0.2], 2))

        # Flat positive & negative plateaus (odd and even length)
        odd_pos = [1.0] * 10 + [0.8, 0.2, 0.2, 0.2, 0.7] + [1.0] * 10
        g_odd = group_grazing_extrema(odd_pos)
        self.assertEqual(len(g_odd), 1)
        self.assertEqual((g_odd[0]["start_idx"], g_odd[0]["end_idx"], g_odd[0]["rep_idx"]), (11, 13, 12))

        even_pos = [1.0] * 10 + [0.8, 0.2, 0.2, 0.2, 0.2, 0.7] + [1.0] * 10
        g_even = group_grazing_extrema(even_pos)
        self.assertEqual(len(g_even), 1)
        # Center of [11, 14] is 12.5 -> lower index 12 wins tie
        self.assertEqual((g_even[0]["start_idx"], g_even[0]["end_idx"], g_even[0]["rep_idx"]), (11, 14, 12))

        odd_neg = [-1.0] * 10 + [-0.8, -0.2, -0.2, -0.2, -0.7] + [-1.0] * 10
        g_neg = group_grazing_extrema(odd_neg)
        self.assertEqual(len(g_neg), 1)
        self.assertEqual(g_neg[0]["rep_idx"], 12)
        self.assertEqual(g_neg[0]["sign"], "non_positive")

    def test_option_a_refinement_endpoint_reuse_secondary_crossing_and_cap(self) -> None:
        t0 = datetime(2024, 1, 1, 0, 0, 0, tzinfo=timezone.utc)
        step = _SOL_IN_EARTH_SECONDS / SOL_INTEGRATION_SUBSTEPS
        base_times = [t0 + timedelta(seconds=i * step) for i in range(SOL_BASE_GRID_POINTS)]

        # 1. Mixed-diurnal curve with one grazing positive dip at index 200 containing a hidden crossing
        elevs = [-5.0] * SOL_BASE_GRID_POINTS
        for i in range(60, 240):
            elevs[i] = 5.0
        elevs[199] = 0.8
        elevs[200] = 0.2
        elevs[201] = 0.7

        base_set = set(base_times)
        seen_times: list[datetime] = []

        def _eval_hidden(dt_mid: datetime) -> float:
            seen_times.append(dt_mid)
            # Force negative excursion inside right flank (200, 201)
            if base_times[200] < dt_mid < base_times[201]:
                return -0.05
            return 0.4

        diag = analyze_sol_elevation_grid(base_times, elevs, _eval_hidden)
        self.assertEqual(diag["illumination_regime"], "mixed_diurnal_sampled")
        self.assertEqual(diag["grazing_extremum_count"], 1)
        self.assertEqual(diag["grazing_refined_interval_count"], 2)
        self.assertEqual(diag["grazing_additional_evaluations"], 2 * REFINEMENT_INTERIOR_POINTS_PER_INTERVAL)
        self.assertEqual(REFINEMENT_SUBINTERVALS_PER_INTERVAL, 16)
        self.assertEqual(REFINEMENT_STEP_MARS_SECONDS, 18.75)
        self.assertEqual(diag["grazing_refinement_status"], "refined_additional_crossing_found")
        self.assertFalse(diag["grazing_refinement_truncated"])
        # Endpoints MUST be reused, never re-evaluated
        self.assertTrue(all(t not in base_set for t in seen_times))
        # Diagnostic refinement MUST NOT alter fixed-grid duration
        diag_no_cross = analyze_sol_elevation_grid(base_times, elevs, lambda _t: 0.4)
        self.assertEqual(
            diag["estimated_sun_above_ellipsoid_mars_hours"],
            diag_no_cross["estimated_sun_above_ellipsoid_mars_hours"],
        )

        # 2. Six distinct extrema -> deterministic 4-extrema cap & explicit truncation disclosure
        many = [2.0] * SOL_BASE_GRID_POINTS
        specs = [(20, 0.45), (60, 0.15), (100, 0.35), (140, 0.10), (180, 0.25), (220, 0.40)]
        for idx, val in specs:
            many[idx] = val
        cap_calls: list[datetime] = []
        cap_diag = analyze_sol_elevation_grid(base_times, many, lambda t: (cap_calls.append(t) or 0.5))
        self.assertEqual(cap_diag["grazing_extremum_count"], 6)
        self.assertEqual(cap_diag["grazing_refined_extremum_count"], MAX_REFINED_EXTREMA)
        self.assertEqual(cap_diag["grazing_unrefined_extremum_count"], 2)
        self.assertTrue(cap_diag["grazing_refinement_truncated"])
        self.assertEqual(cap_diag["grazing_refined_interval_count"], 8)
        self.assertEqual(cap_diag["grazing_additional_evaluations"], 120)
        self.assertEqual(len(cap_calls), 120)
        self.assertEqual(cap_diag["grazing_refinement_status"], "partially_refined_no_crossing_found")

        # 3. Full-sol constant near-zero run -> 0 flanks, 0 extra calls, truthful note
        flat = [0.2] * SOL_BASE_GRID_POINTS
        flat_diag = analyze_sol_elevation_grid(base_times, flat, lambda _t: 0.2)
        self.assertEqual(flat_diag["grazing_extremum_count"], 1)
        self.assertEqual(flat_diag["grazing_refined_interval_count"], 0)
        self.assertEqual(flat_diag["grazing_additional_evaluations"], 0)
        self.assertEqual(flat_diag["grazing_boundary_candidate_indices"], [0, 288])
        self.assertIn("0 eligible flanking intervals", str(flat_diag["grazing_refinement_note"]))
        self.assertIn("no interval refinement was performed", str(flat_diag["grazing_refinement_note"]))

    def test_wrapped_rounding_and_midnight_local_sol_consistency(self) -> None:
        # P2-1: wrapped rounding keeps periodic outputs strictly inside [0, modulus)
        self.assertEqual(_round_wrapped(-1e-9, 24.0, 5), 0.0)
        self.assertEqual(_round_wrapped(0.0, 24.0, 5), 0.0)
        self.assertEqual(_round_wrapped(-0.0, 24.0, 5), 0.0)
        self.assertEqual(_round_wrapped(23.999996, 24.0, 5), 0.0)
        self.assertEqual(_round_wrapped(23.999994, 24.0, 5), 23.99999)
        self.assertEqual(_round_wrapped(359.999996, 360.0, 5), 0.0)
        self.assertEqual(_round_wrapped(359.999994, 360.0, 5), 359.99999)

        # P1-1: local_sol_start_number and samples[0].local_sol_number agree across 72 longitudes
        base_dt = datetime(2024, 6, 15, 0, 0, 0, tzinfo=timezone.utc)
        for lon in range(-180, 180, 5):
            local_curve = compute_mars24_sol_curve(base_dt, lon_east_deg=float(lon), lat_deg=0.0, samples=3, mode="local_sol")
            self.assertGreaterEqual(local_curve.samples[0].lmst_hours, 0.0)
            self.assertLess(local_curve.samples[0].lmst_hours, 24.0)
            self.assertGreaterEqual(local_curve.samples[-1].lmst_hours, 0.0)
            self.assertLess(local_curve.samples[-1].lmst_hours, 24.0)
            self.assertEqual(local_curve.local_sol_start_number, local_curve.samples[0].local_sol_number)
            self.assertEqual(local_curve.samples[-1].local_sol_number, local_curve.local_sol_start_number + 1)

            midnight_dt = datetime.fromisoformat(local_curve.start_utc.replace("Z", "+00:00"))
            from_curve = compute_mars24_sol_curve(midnight_dt, lon_east_deg=float(lon), lat_deg=0.0, samples=3, mode="from_timestamp")
            self.assertEqual(from_curve.local_sol_start_number, from_curve.samples[0].local_sol_number)
            self.assertGreaterEqual(from_curve.samples[0].lmst_hours, 0.0)
            self.assertLess(from_curve.samples[0].lmst_hours, 24.0)

        # Immediately before and after midnight boundary
        self.assertEqual(_compute_local_sol_number(50000.0 - 1e-4, 0.0), 49999)
        self.assertEqual(_compute_local_sol_number(50000.0 - 1e-8, 0.0), 50000)
        self.assertEqual(_compute_local_sol_number(50000.0, 0.0), 50000)
        self.assertEqual(_compute_local_sol_number(50000.0 + 1e-4, 0.0), 50000)

    def test_south_polar_sampled_illumination_regimes(self) -> None:
        # 2025-06-15: Ls ~97 deg, dec ~+25.2 deg -> Southern Winter (polar night at -87.9 S)
        winter_curve = compute_mars24_sol_curve(
            dt_utc=datetime(2025, 6, 15, 0, 0, 0, tzinfo=timezone.utc),
            lon_east_deg=-114.5,
            lat_deg=-87.9,
            samples=13,
            mode="local_sol",
        )
        self.assertEqual(winter_curve.illumination.illumination_regime, "always_at_or_below_horizon_sampled")
        self.assertEqual(winter_curve.illumination.estimated_sun_above_ellipsoid_mars_hours, 0.0)

        # 2024-06-15: Ls ~275 deg, dec ~-25.3 deg -> Southern Summer (polar day at -87.9 S)
        summer_curve = compute_mars24_sol_curve(
            dt_utc=datetime(2024, 6, 15, 0, 0, 0, tzinfo=timezone.utc),
            lon_east_deg=-114.5,
            lat_deg=-87.9,
            samples=13,
            mode="local_sol",
        )
        self.assertEqual(summer_curve.illumination.illumination_regime, "always_above_horizon_sampled")
        self.assertEqual(summer_curve.illumination.estimated_sun_above_ellipsoid_mars_hours, 24.0)


if __name__ == "__main__":
    unittest.main()
