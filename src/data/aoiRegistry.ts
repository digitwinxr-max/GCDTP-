import type { AoiBoundaryRecord, GeoJsonPolygonGeometry } from '../types/gcdtp.ts';
import {
  DE_AFRICA_GABORONE_DAM_WATERBODY,
  NOTWANE_CATCHMENT_METADATA,
  NOTWANE_UPSTREAM_CATCHMENT_GEOMETRY,
} from './gaboroneNotwaneHydro.ts';

type AoiSourceDefinition = Omit<AoiBoundaryRecord, 'bbox'>;

export function computeGeometryBbox(
  geometry: GeoJsonPolygonGeometry
): [number, number, number, number] {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;

  const visitRing = (ring: number[][]) => {
    for (const [lon, lat] of ring) {
      if (lon < west) west = lon;
      if (lon > east) east = lon;
      if (lat < south) south = lat;
      if (lat > north) north = lat;
    }
  };

  if (geometry.type === 'Polygon') {
    geometry.coordinates.forEach(visitRing);
  } else {
    geometry.coordinates.forEach((poly) => poly.forEach(visitRing));
  }

  return [west, south, east, north];
}

// Authoritative administrative boundary from geoBoundaries BWA-ADM2-55941954
// (RCMRD / SERVIR Botswana ADM2, Public Domain).
// Hydrological features below come from verified Digital Earth Africa Waterbodies WFS
// and HydroSHEDS HydroBASINS Level 7. Facility-level boundaries remain unconfigured.
const AOI_BOUNDARY_DEFINITIONS: AoiSourceDefinition[] = [
  {
    id: 'bwa-adm2-gaborone',
    name: 'Gaborone (ADM2 Sub-District)',
    placeType: 'Administrative Sub-District (ADM2)',
    source: 'geoBoundaries BWA-ADM2-55941954 (shapeID: 55941954B98371115502172)',
    attribution: 'RCMRD / SERVIR Botswana ADM2 via geoBoundaries',
    sourceUrl: 'http://geoportal.rcmrd.org/layers/servir%3Abotswana_adm2',
    license: 'Public Domain',
    verificationStatus: 'verified',
    verificationNotes:
      'Exact 95-vertex ADM2 polygon from geoBoundaries/RCMRD covering Gaborone and its surrounding northern South-East corridor. Not a facility perimeter or hand-drawn box.',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [25.821582, -25.047608],
          [25.84123, -25],
          [25.86019, -24.95405],
          [25.863231, -24.93421],
          [25.86649, -24.929529],
          [25.87946, -24.922051],
          [25.8846, -24.914922],
          [25.889509, -24.887818],
          [25.891159, -24.855521],
          [25.887761, -24.843211],
          [25.87242, -24.822519],
          [25.86922, -24.81717],
          [25.86579, -24.805539],
          [25.86432, -24.78505],
          [25.861679, -24.77277],
          [25.862369, -24.764312],
          [25.86866, -24.755211],
          [25.886829, -24.752959],
          [25.898081, -24.754129],
          [25.912469, -24.743032],
          [25.929271, -24.72401],
          [25.933679, -24.721211],
          [25.948119, -24.718839],
          [25.99037, -24.72001],
          [26.01186, -24.7206],
          [26.026029, -24.71867],
          [26.03957, -24.71418],
          [26.05017, -24.713239],
          [26.05584, -24.71026],
          [26.106077, -24.699304],
          [26.11247, -24.697909],
          [26.12227, -24.692799],
          [26.130952, -24.694999],
          [26.174351, -24.685449],
          [26.182212, -24.683719],
          [26.158609, -24.65028],
          [26.150001, -24.636391],
          [26.14139, -24.62278],
          [26.128331, -24.614719],
          [26.11306, -24.605281],
          [26.097501, -24.595831],
          [26.082219, -24.58694],
          [26.066949, -24.5775],
          [26.05167, -24.568331],
          [26.03639, -24.558889],
          [26.020831, -24.55],
          [26.00556, -24.54056],
          [25.990281, -24.531111],
          [25.974999, -24.521671],
          [25.95972, -24.51278],
          [25.949681, -24.506571],
          [25.937781, -24.52],
          [25.924441, -24.533889],
          [25.910001, -24.548058],
          [25.895829, -24.561938],
          [25.881669, -24.57611],
          [25.8675, -24.590001],
          [25.847441, -24.607282],
          [25.839719, -24.617782],
          [25.825559, -24.631942],
          [25.811389, -24.645831],
          [25.79722, -24.65972],
          [25.783051, -24.673889],
          [25.76861, -24.687781],
          [25.755279, -24.70167],
          [25.74111, -24.71583],
          [25.726669, -24.729719],
          [25.7125, -24.74361],
          [25.698331, -24.7575],
          [25.685738, -24.770611],
          [25.68583, -24.78889],
          [25.686671, -24.802499],
          [25.687781, -24.81639],
          [25.68861, -24.830281],
          [25.686671, -24.84528],
          [25.671391, -24.85194],
          [25.65639, -24.858331],
          [25.641108, -24.864441],
          [25.626109, -24.87028],
          [25.639998, -24.888611],
          [25.635559, -24.899171],
          [25.63111, -24.91306],
          [25.626109, -24.926942],
          [25.620831, -24.940831],
          [25.615831, -24.95472],
          [25.610559, -24.968331],
          [25.605561, -24.98222],
          [25.60028, -24.996111],
          [25.595831, -25.01],
          [25.606671, -25.00861],
          [25.62167, -25.007781],
          [25.63694, -25.00611],
          [25.652219, -25.00528],
          [25.667031, -25.0059],
          [25.821582, -25.047608],
        ],
      ],
    },
  },
  {
    id: 'dea-wb-ked7m5wwuf',
    name: 'Gaborone Dam — Historical water extent',
    placeType: 'Historical Surface Waterbody Outline',
    source: `DE Africa Waterbodies (uid=${DE_AFRICA_GABORONE_DAM_WATERBODY.uid}, wb_id=${DE_AFRICA_GABORONE_DAM_WATERBODY.wbId})`,
    attribution: DE_AFRICA_GABORONE_DAM_WATERBODY.attribution,
    sourceUrl:
      'https://geoserver.digitalearth.africa/geoserver/wfs?service=WFS&version=1.1.0&request=GetFeature&typeName=waterbodies:DEAfrica_Waterbodies',
    license: 'CC BY 4.0',
    verificationStatus: 'verified',
    verificationNotes:
      'Verified 1,161-vertex polygon (~18.43 km² historical water extent) matching Gaborone Dam location (25.9167°E, -24.7167°S). Historical water extent only — not current water area, dam capacity, official WUC shoreline, or flood extent.',
    geometry: DE_AFRICA_GABORONE_DAM_WATERBODY.geometry,
  },
  {
    id: 'hydrosheds-notwane-catchment',
    name: 'Notwane Upstream Catchment (HydroBASINS L7)',
    placeType: 'Upstream River Catchment (3 Sub-Basins)',
    source:
      'HydroBASINS Africa L7 (HYBAS_ID 1071580810, 1071585930, 1071585980; 5,197.3 km²)',
    attribution: NOTWANE_CATCHMENT_METADATA.attribution,
    sourceUrl: 'https://www.hydrosheds.org/products/hydrobasins',
    license: NOTWANE_CATCHMENT_METADATA.license,
    verificationStatus: 'verified',
    verificationNotes:
      'Verified HydroBASINS Level 7 catchment topology draining upstream sub-basins 1071585930 & 1071585980 into Gaborone Dam sub-basin 1071580810.',
    geometry: NOTWANE_UPSTREAM_CATCHMENT_GEOMETRY,
  },
  {
    id: 'unconfigured-wat-002',
    assetId: 'WAT-002',
    name: 'Gaborone Dam Official WUC Reservoir Shoreline',
    placeType: 'Official Reservoir High-Water Boundary',
    source: 'Unconfigured',
    attribution: 'Pending authoritative WUC boundary',
    sourceUrl: '',
    license: 'Pending',
    verificationStatus: 'unconfigured',
    verificationNotes:
      'DE Africa Waterbody ked7m5wwuf provides historical water extent only, not an official Water Utilities Corporation (WUC) high-water reservoir shoreline or storage curve.',
    neededBoundarySource:
      'Water Utilities Corporation (WUC) / Dept. of Water & Sanitation official reservoir high-water shoreline Polygon GeoJSON',
    geometry: null,
  },
  {
    id: 'unconfigured-eng-001',
    assetId: 'ENG-001',
    name: 'Morupule B Power Complex',
    placeType: 'Power Generation Hub',
    source: 'Unconfigured',
    attribution: 'Pending authoritative boundary',
    sourceUrl: '',
    license: 'Pending',
    verificationStatus: 'unconfigured',
    verificationNotes:
      'No verified facility perimeter available in open administrative datasets.',
    neededBoundarySource:
      'Botswana Power Corporation (BPC) / Dept. of Surveys & Mapping plant lease parcel GeoJSON',
    geometry: null,
  },
  {
    id: 'unconfigured-min-006',
    assetId: 'MIN-006',
    name: 'Orapa Diamond Mine',
    placeType: 'Industrial Mining Facility',
    source: 'Unconfigured',
    attribution: 'Pending authoritative boundary',
    sourceUrl: '',
    license: 'Pending',
    verificationStatus: 'unconfigured',
    verificationNotes:
      'No verified mining lease polygon available in open administrative datasets.',
    neededBoundarySource:
      'Debswana / Botswana Dept. of Mines Orapa mining license parcel GeoJSON',
    geometry: null,
  },
  {
    id: 'unconfigured-min-007',
    assetId: 'MIN-007',
    name: 'Jwaneng Diamond Mine',
    placeType: 'Industrial Mining Facility',
    source: 'Unconfigured',
    attribution: 'Pending authoritative boundary',
    sourceUrl: '',
    license: 'Pending',
    verificationStatus: 'unconfigured',
    verificationNotes:
      'No verified mining lease polygon available in open administrative datasets.',
    neededBoundarySource:
      'Debswana / Botswana Dept. of Mines mining license boundary GeoJSON',
    geometry: null,
  },
  {
    id: 'unconfigured-trn-010',
    assetId: 'TRN-010',
    name: 'Kazungula Smart Bridge Corridor',
    placeType: 'Cross-Border Transit Link',
    source: 'Unconfigured',
    attribution: 'Pending authoritative boundary',
    sourceUrl: '',
    license: 'Pending',
    verificationStatus: 'unconfigured',
    verificationNotes:
      'No verified transboundary bridge reserve polygon configured.',
    neededBoundarySource:
      'Kazungula Bridge Authority / Ministry of Transport road & bridge reserve GeoJSON',
    geometry: null,
  },
];

export const AOI_REGISTRY: AoiBoundaryRecord[] = AOI_BOUNDARY_DEFINITIONS.map((entry) => ({
  ...entry,
  bbox: entry.geometry ? computeGeometryBbox(entry.geometry) : undefined,
}));

export function getFirstVerifiedAoi(): AoiBoundaryRecord | undefined {
  return AOI_REGISTRY.find((aoi) => aoi.verificationStatus === 'verified' && aoi.geometry !== null);
}
