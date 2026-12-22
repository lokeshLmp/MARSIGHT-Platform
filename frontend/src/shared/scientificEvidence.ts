/**
 * Canonical scientific evidence categories matching backend/science_api/evidence.py.
 * A catalogue listing alone does not constitute evidence of live integration.
 */
export type EvidenceCategory =
  | 'measured_orbital_observation'
  | 'measured_terrain_product'
  | 'derived_terrain_measurement'
  | 'derived_deterministic_calculation'
  | 'interpreted_geological_mapping'
  | 'historical_measurement'
  | 'climatological_range'
  | 'engineering_assumption'
  | 'unavailable'

export const EVIDENCE_CATEGORY_LABELS: Record<EvidenceCategory, string> = {
  measured_orbital_observation: 'Measured orbital observation',
  measured_terrain_product: 'Measured terrain product',
  derived_terrain_measurement: 'Derived terrain measurement',
  derived_deterministic_calculation: 'Derived deterministic calculation',
  interpreted_geological_mapping: 'Interpreted geological mapping',
  historical_measurement: 'Historical measurement',
  climatological_range: 'Climatological range',
  engineering_assumption: 'Engineering assumption',
  unavailable: 'Unavailable',
}

export interface ScientificEvidenceRecord {
  category: EvidenceCategory
  source: string
  product_or_collection_id?: string | null
  spatial_coverage: string
  resolution?: string | null
  date_value?: string | null
  date_verified: boolean
  crs?: string | null
  vertical_reference?: string | null
  processing_method: string
  limitations: string[]
  missing_data_state: string
}
