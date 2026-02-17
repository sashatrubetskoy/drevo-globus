/**
 * Utilities for bundling/aggregating GeoJSON path features.
 */

import { createForceEdgeBundling } from './forceEdgeBundling.js';

/**
 * Aggregate similar route segments into weighted flow lines.
 * Creates clean "cable" visualization by merging similar routes.
 *
 * @param {Object} geojson - GeoJSON FeatureCollection with LineString features
 * @param {Object} options - Options
 * @param {number} options.gridSize - Grid cell size in degrees for grouping endpoints (default: 2.0)
 * @param {number} options.generationWindow - Max generation difference to merge (default: null = ignore generation)
 * @returns {Object} - GeoJSON with aggregated flows, each with a 'weight' property
 */
export function aggregateFlows(geojson, options = {}) {
  if (!geojson || !geojson.features || geojson.features.length === 0) {
    return geojson;
  }

  const { gridSize = 2.0, generationWindow = null } = options;

  // Round coordinate to grid cell
  const toGrid = (val) => Math.round(val / gridSize) * gridSize;
  const gridKey = (lng, lat) => `${toGrid(lng)},${toGrid(lat)}`;

  // Round generation to window
  const genKey = (gen) => {
    if (generationWindow === null || gen === undefined) return '';
    return `|g${Math.round(gen / (generationWindow + 1)) * (generationWindow + 1)}`;
  };

  // Group segments by gridded (start, end) pairs and optionally generation
  const flowMap = new Map();

  for (const feature of geojson.features) {
    if (feature.geometry.type !== 'LineString') continue;
    const coords = feature.geometry.coordinates;
    if (coords.length < 2) continue;

    const color = feature.properties?.color || '#888';
    const generation = feature.properties?.generation;

    // Process each segment
    for (let i = 0; i < coords.length - 1; i++) {
      const [lng1, lat1] = coords[i];
      const [lng2, lat2] = coords[i + 1];

      const startKey = gridKey(lng1, lat1);
      const endKey = gridKey(lng2, lat2);

      // Skip if same grid cell
      if (startKey === endKey) continue;

      // Keep direction - don't normalize (A→B is different from B→A)
      // Include generation in key if generationWindow is set
      const flowKey = `${startKey}|${endKey}${genKey(generation)}`;

      if (!flowMap.has(flowKey)) {
        flowMap.set(flowKey, {
          count: 0,
          colors: [],
          coords: [], // Collect all actual coordinates for averaging
        });
      }

      const flow = flowMap.get(flowKey);
      flow.count++;
      flow.colors.push({ color, generation: feature.properties?.generation });
      flow.coords.push([[lng1, lat1], [lng2, lat2]]);
    }
  }

  // Convert flows to features
  const features = [];

  for (const [key, flow] of flowMap) {
    // Average the coordinates for smoother result
    const avgStart = [0, 0];
    const avgEnd = [0, 0];
    for (const [[lng1, lat1], [lng2, lat2]] of flow.coords) {
      avgStart[0] += lng1;
      avgStart[1] += lat1;
      avgEnd[0] += lng2;
      avgEnd[1] += lat2;
    }
    avgStart[0] /= flow.count;
    avgStart[1] /= flow.count;
    avgEnd[0] /= flow.count;
    avgEnd[1] /= flow.count;

    // Pick color from most recent (lowest) generation, like clusters
    let dominantColor = '#888';
    let minGen = Infinity;
    for (const { color, generation } of flow.colors) {
      const gen = generation ?? Infinity;
      if (gen < minGen) {
        minGen = gen;
        dominantColor = color;
      }
    }

    // Create curved path (quadratic bezier approximation via 3 points)
    const midLng = (avgStart[0] + avgEnd[0]) / 2;
    const midLat = (avgStart[1] + avgEnd[1]) / 2;

    // Add slight curve perpendicular to the line (looks nicer than straight)
    const dx = avgEnd[0] - avgStart[0];
    const dy = avgEnd[1] - avgStart[1];
    const len = Math.sqrt(dx * dx + dy * dy);
    const curvature = 0.1; // How much to curve
    const perpX = -dy / len * curvature * len;
    const perpY = dx / len * curvature * len;

    const curvedMid = [midLng + perpX, midLat + perpY];

    // Create smooth curve with multiple points
    const curvePoints = [];
    const steps = 10;
    for (let t = 0; t <= steps; t++) {
      const p = t / steps;
      // Quadratic bezier: (1-t)²·P0 + 2(1-t)t·P1 + t²·P2
      const x = (1 - p) * (1 - p) * avgStart[0] +
                2 * (1 - p) * p * curvedMid[0] +
                p * p * avgEnd[0];
      const y = (1 - p) * (1 - p) * avgStart[1] +
                2 * (1 - p) * p * curvedMid[1] +
                p * p * avgEnd[1];
      curvePoints.push([x, y]);
    }

    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: curvePoints,
      },
      properties: {
        color: dominantColor,
        weight: flow.count,
      },
    });
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}

/**
 * Data-driven mesh bundling.
 * Samples points along segments, clusters them into a mesh, routes through it.
 * Uses adaptive sampling - denser near busy areas (many endpoints).
 *
 * @param {Object} geojson - GeoJSON FeatureCollection with LineString features
 * @param {Object} options - Bundling options
 * @param {number} options.sampleInterval - Base distance between sample points (degrees, default: 8)
 * @param {number} options.minSampleInterval - Minimum interval in busy areas (degrees, default: 3)
 * @param {number} options.clusterRadius - Base radius to cluster samples (degrees, default: 4)
 * @param {number} options.minClusterRadius - Minimum cluster radius near hotspots (degrees, default: 1.5)
 * @param {number} options.spread - Perpendicular spread within bundles (default: 0.5)
 * @param {boolean} options.debug - Include mesh edges as debug geometry (default: false)
 * @returns {Object} - GeoJSON FeatureCollection with bundled paths
 */
export function bundleGeoJSONPaths(geojson, options = {}) {
  if (!geojson || !geojson.features || geojson.features.length === 0) {
    return geojson;
  }

  const {
    sampleInterval = 8,
    minSampleInterval = 3,
    clusterRadius = 4,
    minClusterRadius = 1.5,
    spread = 0.5,
    zScale = 0.5,  // How much flight-level Z affects clustering (higher = more separation)
    debug = false,
  } = options;

  // Step 0: Collect all endpoints to find busy areas
  const endpoints = [];
  for (const feature of geojson.features) {
    if (feature.geometry.type !== 'LineString') continue;
    const coords = feature.geometry.coordinates;
    if (coords.length < 2) continue;
    for (const [lng, lat] of coords) {
      endpoints.push({ lng, lat });
    }
  }

  // Cluster endpoints to find hotspots
  const hotspots = clusterEndpoints(endpoints, clusterRadius);

  // Function to get distance to nearest hotspot
  const distToNearestHotspot = (lng, lat) => {
    let minDist = Infinity;
    for (const hs of hotspots) {
      const dist = Math.sqrt((lng - hs.lng) ** 2 + (lat - hs.lat) ** 2);
      if (dist < minDist) minDist = dist;
    }
    return minDist;
  };

  const hotspotInfluence = clusterRadius * 2;

  // Function to get sample interval at a point (smaller near hotspots)
  const getIntervalAt = (lng, lat) => {
    const minDistToHotspot = distToNearestHotspot(lng, lat);
    if (minDistToHotspot >= hotspotInfluence) return sampleInterval;
    const t = minDistToHotspot / hotspotInfluence;
    return minSampleInterval + (sampleInterval - minSampleInterval) * t;
  };

  // Function to get cluster radius at a point (smaller near hotspots)
  const getClusterRadiusAt = (lng, lat) => {
    const minDistToHotspot = distToNearestHotspot(lng, lat);
    if (minDistToHotspot >= hotspotInfluence) return clusterRadius;
    const t = minDistToHotspot / hotspotInfluence;
    return minClusterRadius + (clusterRadius - minClusterRadius) * t;
  };

  // Step 1: Collect all segments and sample points along them (adaptive)
  // Each sample gets a "flight level" Z for clustering - longer routes fly higher
  // Endpoints have Z=0, so long-haul routes "fly over" them
  const segments = [];
  const samplePoints = [];

  for (const feature of geojson.features) {
    if (feature.geometry.type !== 'LineString') continue;
    const coords = feature.geometry.coordinates;
    if (coords.length < 2) continue;

    const generation = feature.properties?.generation ?? 0;

    for (let i = 0; i < coords.length - 1; i++) {
      const [lng1, lat1] = coords[i];
      const [lng2, lat2] = coords[i + 1];
      const dx = lng2 - lng1;
      const dy = lat2 - lat1;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist < 0.1) continue;

      const segIdx = segments.length;
      segments.push({
        start: [lng1, lat1],
        end: [lng2, lat2],
        dist,
        properties: feature.properties,
        generation,
        samples: [],
      });

      // Add start point with Z=0 (ground level)
      samplePoints.push({
        lng: lng1,
        lat: lat1,
        z: 0,
        segIdx,
        t: 0,
        isEndpoint: true,
      });

      // Adaptive sampling along this segment (intermediate points)
      let traveled = 0;
      while (traveled < dist) {
        const currentLng = lng1 + (dx * traveled) / dist;
        const currentLat = lat1 + (dy * traveled) / dist;
        const interval = getIntervalAt(currentLng, currentLat);
        traveled += interval;

        if (traveled < dist * 0.95) {
          const t = traveled / dist;
          const sampleLng = lng1 + dx * t;
          const sampleLat = lat1 + dy * t;

          // Flight level Z: quick ramp up/down, plateau in middle
          // Ramps over fixed distance (~100km ≈ 1 degree) rather than percentage
          const rampDist = 1; // degrees (~100km)
          const distFromStart = t * dist;
          const distFromEnd = (1 - t) * dist;
          const ramp = Math.min(distFromStart / rampDist, distFromEnd / rampDist, 1);
          const z = ramp * dist;

          samplePoints.push({
            lng: sampleLng,
            lat: sampleLat,
            z,
            segIdx,
            t,
          });
        }
      }

      // Add end point with Z=0 (ground level)
      samplePoints.push({
        lng: lng2,
        lat: lat2,
        z: 0,
        segIdx,
        t: 1,
        isEndpoint: true,
      });
    }
  }

  if (segments.length === 0) return geojson;

  // Step 2: Cluster all sample points (including endpoints) into mesh nodes
  // Endpoints have Z=0, so long-haul mid-journey points won't cluster with them
  const meshNodes = clusterSamplesAdaptive(samplePoints, getClusterRadiusAt, zScale);

  // Step 3: Assign each segment's samples to mesh nodes and build paths
  for (const sample of samplePoints) {
    if (sample.nodeIdx !== undefined) {
      segments[sample.segIdx].samples.push({
        nodeIdx: sample.nodeIdx,
        t: sample.t,
      });
    }
  }

  // Sort each segment's samples by t and dedupe consecutive same nodes
  for (const seg of segments) {
    seg.samples.sort((a, b) => a.t - b.t);
    // Remove consecutive duplicates
    seg.samples = seg.samples.filter((s, i) =>
      i === 0 || s.nodeIdx !== seg.samples[i - 1].nodeIdx
    );
  }

  // Step 4: Track which segments share each mesh edge (all nodes in mesh now)
  // Use normalized edge keys so opposite directions share the same key
  const meshEdgeUsers = new Map();

  const normalizeEdgeKey = (a, b) => a < b ? `${a}|${b}` : `${b}|${a}`;

  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const seg = segments[segIdx];
    const fullPath = seg.samples.map(s => s.nodeIdx);

    for (let i = 0; i < fullPath.length - 1; i++) {
      const edgeKey = normalizeEdgeKey(fullPath[i], fullPath[i + 1]);
      if (!meshEdgeUsers.has(edgeKey)) meshEdgeUsers.set(edgeKey, []);
      meshEdgeUsers.get(edgeKey).push(segIdx);
    }

    seg.fullPath = fullPath;
  }

  // Step 5: Calculate bearing for each segment
  for (const seg of segments) {
    const dx = seg.end[0] - seg.start[0];
    const dy = seg.end[1] - seg.start[1];
    seg.bearing = Math.atan2(dx, dy); // -PI to PI
  }

  // Step 6: Build map of mesh node -> segments using it
  const nodeUsers = new Map();
  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const seg = segments[segIdx];
    if (seg.fullPath.length < 2) continue;
    for (const nodeIdx of seg.fullPath) {
      if (!nodeUsers.has(nodeIdx)) nodeUsers.set(nodeIdx, []);
      nodeUsers.get(nodeIdx).push(segIdx);
    }
  }

  // Step 7: Generate bundled paths with per-node offsets
  const features = [];

  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const seg = segments[segIdx];
    const { fullPath, properties } = seg;

    if (fullPath.length < 2) continue;

    // Build path with offset calculated at each mesh node
    const rawPoints = [];

    for (let i = 0; i < fullPath.length; i++) {
      const nodeIdx = fullPath[i];
      const node = meshNodes[nodeIdx];

      // Get all segments using this node, sort by bearing then generation then segIdx
      const users = nodeUsers.get(nodeIdx) || [segIdx];
      const sorted = [...new Set(users)].sort((a, b) => {
        const bearingDiff = segments[a].bearing - segments[b].bearing;
        if (Math.abs(bearingDiff) > 0.01) return bearingDiff;
        const genDiff = segments[a].generation - segments[b].generation;
        if (genDiff !== 0) return genDiff;
        return a - b;
      });

      const pos = sorted.indexOf(segIdx);
      const count = sorted.length;

      // Calculate offset: fixed spacing between adjacent paths
      // Center the bundle: offset = (pos - midpoint) * spread
      let offset = 0;
      if (count > 1) {
        offset = (pos - (count - 1) / 2) * spread;
      }

      // Calculate perpendicular direction from neighboring nodes
      const prevNode = i > 0 ? meshNodes[fullPath[i - 1]] : null;
      const nextNode = i < fullPath.length - 1 ? meshNodes[fullPath[i + 1]] : null;

      let dx, dy;
      if (prevNode && nextNode) {
        dx = nextNode.lng - prevNode.lng;
        dy = nextNode.lat - prevNode.lat;
      } else if (nextNode) {
        dx = nextNode.lng - node.lng;
        dy = nextNode.lat - node.lat;
      } else if (prevNode) {
        dx = node.lng - prevNode.lng;
        dy = node.lat - prevNode.lat;
      } else {
        dx = 1; dy = 0;
      }

      const len = Math.sqrt(dx * dx + dy * dy);
      let lng = node.lng;
      let lat = node.lat;

      if (len > 0.001 && offset !== 0) {
        const perpX = -dy / len;
        const perpY = dx / len;
        lng += perpX * offset;
        lat += perpY * offset;
      }

      rawPoints.push([lng, lat]);
    }

    // Smooth the offset path
    const smoothed = smoothPathCatmullRom(rawPoints);

    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: smoothed },
      properties,
    });
  }

  // Add debug geometry if requested
  if (debug) {
    // Add mesh edges
    const addedEdges = new Set();
    for (const [edgeKey, users] of meshEdgeUsers) {
      const [fromStr, toStr] = edgeKey.split('|');
      const fromIdx = parseInt(fromStr);
      const toIdx = parseInt(toStr);
      if (isNaN(fromIdx) || isNaN(toIdx)) continue;

      // Avoid duplicate edges
      const normalizedKey = fromIdx < toIdx ? `${fromIdx}-${toIdx}` : `${toIdx}-${fromIdx}`;
      if (addedEdges.has(normalizedKey)) continue;
      addedEdges.add(normalizedKey);

      const fromNode = meshNodes[fromIdx];
      const toNode = meshNodes[toIdx];
      if (!fromNode || !toNode) continue;

      features.push({
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: [[fromNode.lng, fromNode.lat], [toNode.lng, toNode.lat]],
        },
        properties: { debugMeshEdge: true, color: '#000000', weight: users.length },
      });
    }

    // Add mesh nodes as circles (size = Z flight level)
    for (let i = 0; i < meshNodes.length; i++) {
      const node = meshNodes[i];
      features.push({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [node.lng, node.lat],
        },
        properties: {
          debugMeshNode: true,
          nodeIdx: i,
          count: node.count,
          z: node.z || 0,
        },
      });
    }
  }

  return { type: 'FeatureCollection', features };
}

/**
 * Add a point to the mesh, clustering with nearby existing nodes
 */
function addToMesh(nodes, lng, lat, radius) {
  let bestNode = null;
  let minDist = Infinity;

  for (let i = 0; i < nodes.length; i++) {
    const dist = Math.sqrt((lng - nodes[i].lng) ** 2 + (lat - nodes[i].lat) ** 2);
    if (dist < radius && dist < minDist) {
      minDist = dist;
      bestNode = i;
    }
  }

  if (bestNode !== null) {
    // Update existing node centroid
    const node = nodes[bestNode];
    node.lng = (node.lng * node.count + lng) / (node.count + 1);
    node.lat = (node.lat * node.count + lat) / (node.count + 1);
    node.count++;
    return bestNode;
  } else {
    // Create new node
    const idx = nodes.length;
    nodes.push({ lng, lat, count: 1 });
    return idx;
  }
}

/**
 * Cluster endpoints to find hotspots (busy areas)
 * Only keeps clusters with multiple endpoints
 */
function clusterEndpoints(endpoints, radius) {
  const clusters = [];

  for (const pt of endpoints) {
    let bestCluster = null;
    let minDist = Infinity;

    for (let i = 0; i < clusters.length; i++) {
      const dist = Math.sqrt(
        (pt.lng - clusters[i].lng) ** 2 +
        (pt.lat - clusters[i].lat) ** 2
      );
      if (dist < radius && dist < minDist) {
        minDist = dist;
        bestCluster = i;
      }
    }

    if (bestCluster !== null) {
      const c = clusters[bestCluster];
      c.lng = (c.lng * c.count + pt.lng) / (c.count + 1);
      c.lat = (c.lat * c.count + pt.lat) / (c.count + 1);
      c.count++;
    } else {
      clusters.push({ lng: pt.lng, lat: pt.lat, count: 1 });
    }
  }

  // Only return clusters with multiple endpoints (actual hotspots)
  return clusters.filter(c => c.count >= 3);
}

/**
 * Cluster sample points into mesh nodes (adaptive radius)
 * Uses 3D distance: lng, lat, Z (flight level)
 * - Z separates long-haul routes from local traffic
 * Note: Opposite-direction separation is handled post-routing via lane offset
 */
function clusterSamplesAdaptive(samples, getRadiusAt, zScale) {
  const nodes = [];

  for (const sample of samples) {
    const radius = getRadiusAt(sample.lng, sample.lat);
    const sampleZ = sample.z || 0;
    let bestNode = null;
    let minDist = Infinity;

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      // 3D distance: lng, lat, scaled Z
      const dLng = sample.lng - node.lng;
      const dLat = sample.lat - node.lat;
      const dZ = (sampleZ - node.z) * zScale;
      const dist = Math.sqrt(dLng * dLng + dLat * dLat + dZ * dZ);

      if (dist < radius && dist < minDist) {
        minDist = dist;
        bestNode = i;
      }
    }

    if (bestNode !== null) {
      // Add to existing node (update centroid)
      const node = nodes[bestNode];
      const n = node.count;
      node.lng = (node.lng * n + sample.lng) / (n + 1);
      node.lat = (node.lat * n + sample.lat) / (n + 1);
      node.z = (node.z * n + sampleZ) / (n + 1);
      node.count++;
      sample.nodeIdx = bestNode;
    } else {
      // Create new node
      sample.nodeIdx = nodes.length;
      nodes.push({
        lng: sample.lng,
        lat: sample.lat,
        z: sampleZ,
        count: 1,
      });
    }
  }

  return nodes;
}

/**
 * Smooth path using Catmull-Rom spline
 */
function smoothPathCatmullRom(points, segmentsPerEdge = 8) {
  if (points.length <= 2) return points;

  const result = [];

  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    const isLast = i === points.length - 2;

    for (let j = 0; j <= (isLast ? segmentsPerEdge : segmentsPerEdge - 1); j++) {
      const t = j / segmentsPerEdge;
      const t2 = t * t;
      const t3 = t2 * t;

      const lng = 0.5 * (
        2 * p1[0] +
        (-p0[0] + p2[0]) * t +
        (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
        (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3
      );

      const lat = 0.5 * (
        2 * p1[1] +
        (-p0[1] + p2[1]) * t +
        (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
        (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3
      );

      result.push([lng, lat]);
    }
  }

  return result;
}

/**
 * Bundle paths but preserve original path identity (don't split into segments).
 * This version keeps each person's complete path as one feature but bundles
 * the intermediate points.
 *
 * @param {Object} geojson - GeoJSON FeatureCollection with LineString features
 * @param {Object} options - Bundling options
 * @returns {Object} - GeoJSON FeatureCollection with bundled paths
 */
export function bundleGeoJSONPathsPreserveIdentity(geojson, options = {}) {
  if (!geojson || !geojson.features || geojson.features.length === 0) {
    return geojson;
  }

  const {
    compatibility = 0.5,
    cycles = 4,
    iterations = 60,
  } = options;

  // For this approach, we treat each complete path as a single "edge"
  // The bundling will create intermediate control points

  const nodes = {};
  const edges = [];
  const edgeToFeatureIndex = []; // Track which original feature each edge corresponds to
  const selfLoopFeatures = []; // Features where start == end (can't be bundled)
  let nodeId = 0;

  const coordKey = (lng, lat) => `${lng.toFixed(6)},${lat.toFixed(6)}`;

  const getNodeId = (lng, lat) => {
    const key = coordKey(lng, lat);
    if (!(key in nodes)) {
      const id = `n${nodeId++}`;
      // Simple linear scaling - avoids issues with latitude-dependent transforms
      // Scale factor of 100 for numeric stability
      nodes[key] = {
        id,
        x: lng * 100,
        y: lat * 100,
        lng,
        lat,
      };
    }
    return nodes[key].id;
  };

  // Create an edge for each path (start to end)
  for (let featureIdx = 0; featureIdx < geojson.features.length; featureIdx++) {
    const feature = geojson.features[featureIdx];
    if (feature.geometry.type !== 'LineString') continue;
    const coords = feature.geometry.coordinates;
    if (coords.length < 2) continue;

    const [startLng, startLat] = coords[0];
    const [endLng, endLat] = coords[coords.length - 1];

    // Check if start and end are the same (self-loop) - these can't be bundled
    const startKey = coordKey(startLng, startLat);
    const endKey = coordKey(endLng, endLat);
    if (startKey === endKey) {
      // Keep the original feature as-is
      selfLoopFeatures.push(feature);
      continue;
    }

    const sourceId = getNodeId(startLng, startLat);
    const targetId = getNodeId(endLng, endLat);

    edges.push({ source: sourceId, target: targetId });
    edgeToFeatureIndex.push(featureIdx);
  }

  // If no bundleable edges, return original with self-loops
  if (edges.length === 0) {
    return geojson;
  }

  const nodeDict = {};
  for (const key in nodes) {
    const node = nodes[key];
    nodeDict[node.id] = { x: node.x, y: node.y };
  }

  const bundler = createForceEdgeBundling()
    .nodes(nodeDict)
    .edges(edges)
    .compatibility_threshold(compatibility)
    .cycles(cycles)
    .iterations(iterations);

  const bundledEdges = bundler();

  const features = [];

  // Add bundled features
  for (let i = 0; i < bundledEdges.length; i++) {
    const bundledPoints = bundledEdges[i];
    const originalFeatureIdx = edgeToFeatureIndex[i];
    const originalFeature = geojson.features[originalFeatureIdx];

    // Skip if we somehow get misaligned (safety check)
    if (!originalFeature) continue;

    const coordinates = bundledPoints.map((pt) => {
      // Simple reverse of linear scaling
      const lng = pt.x / 100;
      const lat = pt.y / 100;
      return [lng, lat];
    });

    // Validate coordinates
    const validCoords = coordinates.filter(
      ([lng, lat]) => isFinite(lng) && isFinite(lat)
    );
    if (validCoords.length < 2) continue;

    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: validCoords,
      },
      properties: originalFeature.properties,
    });
  }

  // Add back self-loop features unchanged
  for (const feature of selfLoopFeatures) {
    features.push(feature);
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}
