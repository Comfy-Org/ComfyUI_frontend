import * as d from 'typegpu/data'

export const BrushUniforms = d.struct({
  brushColor: d.vec3f,
  brushOpacity: d.f32,
  hardness: d.f32,
  screenSize: d.vec2f,
  brushShape: d.u32,
})

export const StrokePoint = d.struct({
  pos: d.location(0, d.vec2f),
  size: d.location(1, d.f32),
  pressure: d.location(2, d.f32),
})
