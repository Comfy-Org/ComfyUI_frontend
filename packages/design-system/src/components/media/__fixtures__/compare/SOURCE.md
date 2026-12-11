# Compare-story fixtures

All three images are cut from one photograph:
"Patio de los Arrayanes detail Alhambra Granada Spain.jpg" by Jebulon (2012-08-14),
CC0 1.0 public domain dedication.
https://commons.wikimedia.org/wiki/File:Patio_de_los_Arrayanes_detail_Alhambra_Granada_Spain.jpg

The fixtures are encoded as lossy WebP at quality 75.

- `alhambra-after.webp`: 1800x1200 crop of the original at its native resolution
  (no rescale). Stands in for an upscaler's 4x output.
- `alhambra-before-quarter.webp`: that crop downscaled 4x (450x300, Lanczos).
  Stands in for the low-resolution input an upscale starts from.
- `alhambra-kontext-graded.webp`: the centre 1200x1200 square of that crop,
  colour-graded. Stands in for a Kontext edit that centre-crops its input;
  that edit's Before is `alhambra-after.webp`.
