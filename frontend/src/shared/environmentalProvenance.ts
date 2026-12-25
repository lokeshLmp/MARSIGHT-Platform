/**
 * Orthogonal environmental provenance classification for static regional
 * environmental reference factors in marsRegions.ts.
 *
 * Design invariants:
 * - Preserves all 9 canonical EvidenceCategory values in scientificEvidence.ts unchanged.
 * - Preserves all legacy classification strings in marsRegions.ts unchanged.
 * - Never classifies planetary surface gravity as a historical mission measurement.
 * - Never classifies static orbital reference ranges as instantaneous deterministic Mars24 outputs.
 * - Never uses 'unavailable' as a generic fallback for known or unmapped factors.
 */
import type { EvidenceCategory } from './scientificEvidence'

export type EnvironmentalProvenanceClass =
  | 'published_physical_constant'
  | 'orbital_geometry_reference_range'
  | 'orbital_mechanics_reference'
  | 'climatological_range'
  | 'historical_mission_measurement'
  | 'engineering_assumption'
  | 'dataset_coverage_gap'
  | 'unmapped_provenance'

export const ENVIRONMENTAL_PROVENANCE_LABELS: Record<EnvironmentalProvenanceClass, string> = {
  published_physical_constant: 'Published physical constant',
  orbital_geometry_reference_range: 'Orbital geometry reference range',
  orbital_mechanics_reference: 'Orbital mechanics reference',
  climatological_range: 'Climatological range',
  historical_mission_measurement: 'Historical mission measurement',
  engineering_assumption: 'Engineering assumption',
  dataset_coverage_gap: 'Dataset coverage gap',
  unmapped_provenance: 'Unmapped provenance',
}

export interface EnvironmentalProvenanceEntry {
  provenanceClass: EnvironmentalProvenanceClass
  canonicalEvidenceCategory: EvidenceCategory | null
  rationale: string
}

export interface ResolvedEnvironmentalProvenance extends EnvironmentalProvenanceEntry {
  label: string
}

export const ENVIRONMENTAL_FACTOR_PROVENANCE_MAP: Readonly<Record<string, EnvironmentalProvenanceEntry>> = {
  // Jezero Crater (6 factors)
  'jezero::Surface gravity': {
    provenanceClass: 'published_physical_constant',
    canonicalEvidenceCategory: null,
    rationale: 'Standard planetary physical constant from NASA Mars Fact Sheet, not a mission measurement or ephemeral output.',
  },
  'jezero::Basin elevation & pressure': {
    provenanceClass: 'climatological_range',
    canonicalEvidenceCategory: 'climatological_range',
    rationale: 'Published seasonal atmospheric pressure range derived from MOLA/REMS/MEDA climatology.',
  },
  'jezero::Equatorial diurnal thermal swing': {
    provenanceClass: 'climatological_range',
    canonicalEvidenceCategory: 'climatological_range',
    rationale: 'Published diurnal temperature range from THEMIS/MEDA climatology, not live telemetry.',
  },
  'jezero::Surface GCR / SEP radiation baseline': {
    provenanceClass: 'historical_mission_measurement',
    canonicalEvidenceCategory: 'historical_measurement',
    rationale: 'Published MSL Curiosity RAD quiet-Sun surface dose baseline (applied as a regional reference).',
  },
  'jezero::Earth–Mars one-way light time': {
    provenanceClass: 'orbital_geometry_reference_range',
    canonicalEvidenceCategory: null,
    rationale: 'Static orbital-geometry range (0.36–2.68 AU); Mars24 does NOT compute instantaneous light time.',
  },
  'jezero::EVA mobility planning baseline': {
    provenanceClass: 'engineering_assumption',
    canonicalEvidenceCategory: 'engineering_assumption',
    rationale: 'Illustrative MARSIGHT planning parameter, not a validated human-safety specification.',
  },

  // Gale Crater (6 factors)
  'gale::Surface gravity': {
    provenanceClass: 'published_physical_constant',
    canonicalEvidenceCategory: null,
    rationale: 'Standard planetary physical constant from NASA Mars Fact Sheet, not a mission measurement or ephemeral output.',
  },
  'gale::Gale floor air pressure': {
    provenanceClass: 'historical_mission_measurement',
    canonicalEvidenceCategory: 'historical_measurement',
    rationale: 'Historical seasonal CO2 pressure cycle measured by MSL Curiosity REMS.',
  },
  'gale::Surface air/ground temperature': {
    provenanceClass: 'historical_mission_measurement',
    canonicalEvidenceCategory: 'historical_measurement',
    rationale: 'Historical diurnal air/ground temperature range reported from MSL Curiosity REMS.',
  },
  'gale::Surface cosmic radiation dose': {
    provenanceClass: 'historical_mission_measurement',
    canonicalEvidenceCategory: 'historical_measurement',
    rationale: 'Historical galactic cosmic ray dose baseline measured by MSL Curiosity RAD.',
  },
  'gale::Earth–Mars one-way light time': {
    provenanceClass: 'orbital_geometry_reference_range',
    canonicalEvidenceCategory: null,
    rationale: 'Static orbital-geometry range; Mars24 does NOT compute instantaneous light time.',
  },
  'gale::Mount Sharp slope hazard threshold': {
    provenanceClass: 'engineering_assumption',
    canonicalEvidenceCategory: 'engineering_assumption',
    rationale: 'Illustrative MARSIGHT slope concern threshold, not a certified trafficability limit.',
  },

  // South Polar Cap (6 factors)
  'south-polar::Surface gravity': {
    provenanceClass: 'published_physical_constant',
    canonicalEvidenceCategory: null,
    rationale: 'Standard planetary physical constant from NASA Mars Fact Sheet, not a mission measurement or ephemeral output.',
  },
  'south-polar::High-plateau pressure (~3.1 km elev)': {
    provenanceClass: 'climatological_range',
    canonicalEvidenceCategory: 'climatological_range',
    rationale: 'Seasonal polar minimum pressure range from atmospheric condensation climatology.',
  },
  'south-polar::Polar seasonal temperature': {
    provenanceClass: 'climatological_range',
    canonicalEvidenceCategory: 'climatological_range',
    rationale: 'Seasonal polar temperature range from MGS TES / Odyssey THEMIS climatology.',
  },
  'south-polar::Polar solar insolation': {
    provenanceClass: 'orbital_mechanics_reference',
    canonicalEvidenceCategory: null,
    rationale: 'Qualitative consequence of Mars 25.19° axial obliquity, distinct from instantaneous Mars24 calculations.',
  },
  'south-polar::THEMIS IR thermal data gap': {
    provenanceClass: 'dataset_coverage_gap',
    canonicalEvidenceCategory: 'unavailable',
    rationale: 'THEMIS Day/Night IR mosaics terminate at ±65° latitude and provide no coverage at -87.9°S.',
  },
  'south-polar::Polar scarp slope planning threshold': {
    provenanceClass: 'engineering_assumption',
    canonicalEvidenceCategory: 'engineering_assumption',
    rationale: 'Illustrative MARSIGHT planning threshold paired with a single local DTEPD COG reference mean.',
  },
}

export function resolveEnvironmentalProvenance(
  regionId: string | null | undefined,
  parameter: string | null | undefined,
): ResolvedEnvironmentalProvenance {
  const key = regionId && parameter ? `${regionId}::${parameter}` : ''
  const entry = key ? ENVIRONMENTAL_FACTOR_PROVENANCE_MAP[key] : undefined
  if (!entry) {
    return {
      provenanceClass: 'unmapped_provenance',
      label: ENVIRONMENTAL_PROVENANCE_LABELS.unmapped_provenance,
      canonicalEvidenceCategory: null,
      rationale: 'No explicit environmental provenance mapping is registered for this region/factor pair.',
    }
  }
  return {
    ...entry,
    label: ENVIRONMENTAL_PROVENANCE_LABELS[entry.provenanceClass],
  }
}
