import assert from 'node:assert/strict'
import test from 'node:test'
import { ORDERED_MARS_REGIONS } from './marsRegions.ts'
import { EVIDENCE_CATEGORY_LABELS } from './scientificEvidence.ts'
import {
  ENVIRONMENTAL_FACTOR_PROVENANCE_MAP,
  ENVIRONMENTAL_PROVENANCE_LABELS,
  resolveEnvironmentalProvenance,
} from './environmentalProvenance.ts'

test('all 9 canonical EvidenceCategory values remain intact and orthogonal to EnvironmentalProvenanceClass', () => {
  assert.deepEqual(Object.keys(EVIDENCE_CATEGORY_LABELS).sort(), [
    'climatological_range',
    'derived_deterministic_calculation',
    'derived_terrain_measurement',
    'engineering_assumption',
    'historical_measurement',
    'interpreted_geological_mapping',
    'measured_orbital_observation',
    'measured_terrain_product',
    'unavailable',
  ])

  assert.deepEqual(Object.keys(ENVIRONMENTAL_PROVENANCE_LABELS).sort(), [
    'climatological_range',
    'dataset_coverage_gap',
    'engineering_assumption',
    'historical_mission_measurement',
    'orbital_geometry_reference_range',
    'orbital_mechanics_reference',
    'published_physical_constant',
    'unmapped_provenance',
  ])
})

test('all 18 regional environmental factors map explicitly with scientific honesty', () => {
  const registeredKeys = []
  for (const region of ORDERED_MARS_REGIONS) {
    for (const factor of region.environmentProfile.factors) {
      const key = `${region.id}::${factor.parameter}`
      registeredKeys.push(key)
      const resolved = resolveEnvironmentalProvenance(region.id, factor.parameter)
      assert.notEqual(
        resolved.provenanceClass,
        'unmapped_provenance',
        `Factor ${key} must be explicitly mapped`,
      )
      // Legacy marsRegions.ts classification string remains preserved
      assert.ok(
        [
          'PUBLISHED SCIENTIFIC REFERENCE',
          'CLIMATOLOGICAL RANGE',
          'HISTORICAL MEASUREMENT',
          'ENGINEERING ASSUMPTION',
        ].includes(factor.classification),
      )
    }
  }

  assert.equal(registeredKeys.length, 18)
  assert.equal(Object.keys(ENVIRONMENTAL_FACTOR_PROVENANCE_MAP).length, 18)

  // Surface gravity is a physical constant, never a historical mission measurement
  for (const regionId of ['jezero', 'gale', 'south-polar']) {
    const g = resolveEnvironmentalProvenance(regionId, 'Surface gravity')
    assert.equal(g.provenanceClass, 'published_physical_constant')
    assert.equal(g.canonicalEvidenceCategory, null)
  }

  // Static Earth-Mars light-time ranges are orbital geometry reference ranges, never Mars24 calculations
  for (const regionId of ['jezero', 'gale']) {
    const lt = resolveEnvironmentalProvenance(regionId, 'Earth–Mars one-way light time')
    assert.equal(lt.provenanceClass, 'orbital_geometry_reference_range')
    assert.equal(lt.canonicalEvidenceCategory, null)
  }

  // Polar solar insolation -> orbital_mechanics_reference (non-canonical null)
  const polarSun = resolveEnvironmentalProvenance('south-polar', 'Polar solar insolation')
  assert.equal(polarSun.provenanceClass, 'orbital_mechanics_reference')
  assert.equal(polarSun.canonicalEvidenceCategory, null)

  // THEMIS gap -> dataset_coverage_gap (canonical 'unavailable')
  const gap = resolveEnvironmentalProvenance('south-polar', 'THEMIS IR thermal data gap')
  assert.equal(gap.provenanceClass, 'dataset_coverage_gap')
  assert.equal(gap.canonicalEvidenceCategory, 'unavailable')

  // Unknown/missing factor -> unmapped_provenance with null (NEVER 'unavailable' fallback)
  const unknown = resolveEnvironmentalProvenance('jezero', 'Nonexistent factor')
  assert.equal(unknown.provenanceClass, 'unmapped_provenance')
  assert.equal(unknown.canonicalEvidenceCategory, null)
  const empty = resolveEnvironmentalProvenance(null, undefined)
  assert.equal(empty.provenanceClass, 'unmapped_provenance')
  assert.equal(empty.canonicalEvidenceCategory, null)
})
