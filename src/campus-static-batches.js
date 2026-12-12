// Runtime-only batches. Keep the individual objects for measurements, feature
// bounds and inspection. The export path builds its own unbatched campus.
export function batchCampusSurfaces(THREE, sources, cellSize = 240) {
  const bins = new Map(), merged = [], center = new THREE.Vector3();
  const inverse = new THREE.Matrix4(), transform = new THREE.Matrix4();
  for (const mesh of sources) {
    const layer = mesh.parent.parent;
    const {geometry, material} = mesh;
    if (!mesh.visible || geometry.index || !geometry.attributes.position.count) continue;
    mesh.updateWorldMatrix(true, false);
    transform.multiplyMatrices(inverse.copy(layer.matrixWorld).invert(), mesh.matrixWorld);
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    geometry.boundingBox.getCenter(center).applyMatrix4(transform);
    const cell = [layer.id, Math.floor(center.x/cellSize), Math.floor(center.z/cellSize),
      mesh.renderOrder, mesh.castShadow, mesh.receiveShadow].join('/');
    const flat = geometry.clone().applyMatrix4(transform);
    const ranges = Array.isArray(material) ? flat.groups : [{start:0,count:flat.attributes.position.count}];
    for (const {start, count, materialIndex} of ranges) {
      if (!count) continue;
      const mat = Array.isArray(material) ? material[materialIndex] : material;
      const key = cell + '/' + mat.id;
      if (!bins.has(key)) bins.set(key, {layer, mat, mesh, length:0, parts:[]});
      const bin = bins.get(key);
      bin.parts.push({flat, start, count, feature:mesh.userData.feature});
      bin.length += count;
    }
    mesh.visible = false;
  }
  for (const {layer, mat, mesh, length, parts} of bins.values()) {
    const g = new THREE.BufferGeometry();
    for (const [name, size] of [['position',3],['normal',3],['uv',2]]) {
      const array = new Float32Array(length * size);
      let offset = 0;
      for (const {flat,start,count} of parts) {
        const attr = flat.getAttribute(name);
        if (attr) array.set(attr.array.subarray(start*size,(start+count)*size),offset);
        offset += count*size;
      }
      g.setAttribute(name, new THREE.BufferAttribute(array, size));
    }
    const batch = new THREE.Mesh(g, mat);
    batch.name = 'campus-surface-' + layer.name;
    batch.renderOrder = mesh.renderOrder;
    batch.castShadow = mesh.castShadow;
    batch.receiveShadow = mesh.receiveShadow;
    // Retain only the face ranges, not the temporary transformed geometries.
    let end = 0;
    const ranges = parts.map(({count,feature}) => ({end:end+=count/3,feature}));
    batch.raycast = raycastSurface(ranges);
    layer.add(batch);
    merged.push(batch);
  }
  return merged;
}

function raycastSurface(ranges) {
  return function (raycaster, hits) {
    const first = hits.length;
    Object.getPrototypeOf(this).raycast.call(this, raycaster, hits);
    for (let i=first; i<hits.length; i++) {
      const hit = hits[i];
      hit.campusFeature = ranges.find(r=>hit.faceIndex<r.end)?.feature;
    }
  };
}
