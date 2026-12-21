use std::collections::BTreeMap;

use anyhow::{Result, anyhow, bail};
use base64::{Engine as _, engine::general_purpose::STANDARD as B64};
use serde_json::{Map, Value, json};

pub const SPRITE_TILE_SIZE: usize = 16;

fn same_pixel(px: &[u8], a: usize, b: usize, bpp: usize) -> bool {
    let ao = a * bpp;
    let bo = b * bpp;
    px[ao..ao + bpp] == px[bo..bo + bpp]
}

/// Paprika cel RLE encoder (bit-for-bit parity with `packages/core/src/sprite.ts` and `server/internal/core/sprite.go`).
pub fn rle_encode(px: &[u8], bpp: usize) -> Vec<u8> {
    if bpp == 0 || px.is_empty() {
        return Vec::new();
    }
    let n = px.len() / bpp;
    let mut out = Vec::with_capacity(px.len() / 2 + 16);
    let mut i = 0;
    while i < n {
        let mut run = 1;
        while i + run < n && run < 129 && same_pixel(px, i, i + run, bpp) {
            run += 1;
        }
        if run >= 2 {
            out.push((run + 126) as u8);
            out.extend_from_slice(&px[i * bpp..i * bpp + bpp]);
            i += run;
            continue;
        }
        let start = i;
        while i < n && i - start < 128 {
            if i + 1 < n && same_pixel(px, i, i + 1, bpp) {
                break;
            }
            i += 1;
        }
        out.push((i - start - 1) as u8);
        out.extend_from_slice(&px[start * bpp..i * bpp]);
    }
    out
}

/// Paprika cel RLE decoder.
pub fn rle_decode(data: &[u8], bpp: usize, pixels: usize) -> Result<Vec<u8>> {
    if bpp == 0 {
        bail!("invalid bpp 0");
    }
    let total = pixels
        .checked_mul(bpp)
        .ok_or_else(|| anyhow!("pixel buffer overflow"))?;
    let mut out = vec![0u8; total];
    let mut o = 0usize;
    let mut i = 0usize;
    while i < data.len() {
        let h = data[i] as usize;
        i += 1;
        let literal = h < 128;
        let count = if literal { h + 1 } else { h - 126 };
        let need = if literal { count * bpp } else { bpp };
        if i + need > data.len() {
            bail!("rle data ends inside a run");
        }
        let write_bytes = count
            .checked_mul(bpp)
            .ok_or_else(|| anyhow!("rle run overflow"))?;
        if o + write_bytes > out.len() {
            bail!("rle data holds more than {pixels} pixels");
        }
        if literal {
            out[o..o + need].copy_from_slice(&data[i..i + need]);
            o += need;
        } else if bpp == 1 {
            let v = data[i];
            out[o..o + count].fill(v);
            o += count;
        } else {
            let pat = &data[i..i + bpp];
            for _ in 0..count {
                out[o..o + bpp].copy_from_slice(pat);
                o += bpp;
            }
        }
        i += need;
    }
    if o != out.len() {
        bail!("rle data holds {} pixels; expected {pixels}", o / bpp);
    }
    Ok(out)
}

fn is_transparent_pixel(px: &[u8], bpp: usize, transparent: Option<u8>) -> bool {
    if bpp == 4 {
        px[3] == 0
    } else if let Some(t) = transparent {
        px[0] == t
    } else {
        false
    }
}

fn fill_transparent(buf: &mut [u8], bpp: usize, transparent: Option<u8>) {
    if bpp == 1
        && let Some(t) = transparent
    {
        buf.fill(t);
    } else {
        buf.fill(0);
    }
}

pub enum SplitCel {
    Link(u64),
    Tiles(BTreeMap<String, String>),
    Raw(Value),
}

/// Splits a Paprika cel JSON object into 16x16 RLE+base64 tiles.
/// Returns `SplitCel::Raw` only for indexed sprites with `transparent == None` (no transparent index)
/// where the cel's explicit bounding box carries semantics beyond pixel values.
pub fn split_cel(cel: &Value, bpp: usize, transparent: Option<u8>) -> Result<SplitCel> {
    let Some(obj) = cel.as_object() else {
        bail!("cel must be an object");
    };
    if let Some(link) = obj.get("link").and_then(Value::as_u64) {
        return Ok(SplitCel::Link(link));
    }
    if bpp == 1 && transparent.is_none() {
        return Ok(SplitCel::Raw(cel.clone()));
    }
    let Some(data_b64) = obj.get("data").and_then(Value::as_str) else {
        return Ok(SplitCel::Tiles(BTreeMap::new()));
    };
    let cx = obj.get("x").and_then(Value::as_u64).unwrap_or(0) as usize;
    let cy = obj.get("y").and_then(Value::as_u64).unwrap_or(0) as usize;
    let cw = obj.get("w").and_then(Value::as_u64).unwrap_or(0) as usize;
    let ch = obj.get("h").and_then(Value::as_u64).unwrap_or(0) as usize;
    if cw == 0 || ch == 0 {
        return Ok(SplitCel::Tiles(BTreeMap::new()));
    }
    let raw = B64
        .decode(data_b64)
        .map_err(|e| anyhow!("cel base64: {e}"))?;
    let px = rle_decode(&raw, bpp, cw * ch)?;

    let tx0 = cx / SPRITE_TILE_SIZE;
    let ty0 = cy / SPRITE_TILE_SIZE;
    let tx1 = (cx + cw - 1) / SPRITE_TILE_SIZE;
    let ty1 = (cy + ch - 1) / SPRITE_TILE_SIZE;

    let mut tiles = BTreeMap::new();
    let mut tile_buf = vec![0u8; SPRITE_TILE_SIZE * SPRITE_TILE_SIZE * bpp];
    for ty in ty0..=ty1 {
        for tx in tx0..=tx1 {
            fill_transparent(&mut tile_buf, bpp, transparent);
            let ox = tx * SPRITE_TILE_SIZE;
            let oy = ty * SPRITE_TILE_SIZE;
            let x_start = cx.max(ox);
            let y_start = cy.max(oy);
            let x_end = (cx + cw).min(ox + SPRITE_TILE_SIZE);
            let y_end = (cy + ch).min(oy + SPRITE_TILE_SIZE);
            let mut has_opaque = false;
            for gy in y_start..y_end {
                for gx in x_start..x_end {
                    let src_off = ((gy - cy) * cw + (gx - cx)) * bpp;
                    let dst_off = ((gy - oy) * SPRITE_TILE_SIZE + (gx - ox)) * bpp;
                    let pix = &px[src_off..src_off + bpp];
                    tile_buf[dst_off..dst_off + bpp].copy_from_slice(pix);
                    if !is_transparent_pixel(pix, bpp, transparent) {
                        has_opaque = true;
                    }
                }
            }
            if has_opaque {
                let enc = B64.encode(rle_encode(&tile_buf, bpp));
                tiles.insert(format!("{tx},{ty}"), enc);
            }
        }
    }
    Ok(SplitCel::Tiles(tiles))
}

fn parse_tile_coord(key: &str) -> Option<(usize, usize)> {
    let (xs, ys) = key.split_once(',')?;
    let tx = xs.parse::<usize>().ok()?;
    let ty = ys.parse::<usize>().ok()?;
    Some((tx, ty))
}

/// Stitches merged 16x16 tiles for one `(layer, frame)` back into a tight bounding-box Paprika cel JSON object.
pub fn stitch_cel(
    tiles: &BTreeMap<String, String>,
    link: Option<u64>,
    raw: Option<&Value>,
    bpp: usize,
    transparent: Option<u8>,
    grid_w: Option<usize>,
    grid_h: Option<usize>,
) -> Option<Value> {
    if !tiles.is_empty() {
        let mut decoded: Vec<(usize, usize, Vec<u8>)> = Vec::with_capacity(tiles.len());
        let mut min_x = usize::MAX;
        let mut min_y = usize::MAX;
        let mut max_x = 0usize;
        let mut max_y = 0usize;
        let mut found = false;

        for (coord, b64) in tiles {
            let Some((tx, ty)) = parse_tile_coord(coord) else {
                continue;
            };
            let Ok(bytes) = B64.decode(b64) else {
                continue;
            };
            let Ok(px) = rle_decode(&bytes, bpp, SPRITE_TILE_SIZE * SPRITE_TILE_SIZE) else {
                continue;
            };
            let ox = tx * SPRITE_TILE_SIZE;
            let oy = ty * SPRITE_TILE_SIZE;
            for ly in 0..SPRITE_TILE_SIZE {
                let gy = oy + ly;
                if let Some(gh) = grid_h
                    && gy >= gh
                {
                    break;
                }
                for lx in 0..SPRITE_TILE_SIZE {
                    let gx = ox + lx;
                    if let Some(gw) = grid_w
                        && gx >= gw
                    {
                        break;
                    }
                    let off = (ly * SPRITE_TILE_SIZE + lx) * bpp;
                    if !is_transparent_pixel(&px[off..off + bpp], bpp, transparent) {
                        min_x = min_x.min(gx);
                        min_y = min_y.min(gy);
                        max_x = max_x.max(gx);
                        max_y = max_y.max(gy);
                        found = true;
                    }
                }
            }
            decoded.push((tx, ty, px));
        }

        if !found {
            return None;
        }
        let cw = max_x - min_x + 1;
        let ch = max_y - min_y + 1;
        let mut out = vec![0u8; cw * ch * bpp];
        fill_transparent(&mut out, bpp, transparent);
        for (tx, ty, px) in decoded {
            let ox = tx * SPRITE_TILE_SIZE;
            let oy = ty * SPRITE_TILE_SIZE;
            let x_start = min_x.max(ox);
            let y_start = min_y.max(oy);
            let x_end = (max_x + 1).min(ox + SPRITE_TILE_SIZE);
            let y_end = (max_y + 1).min(oy + SPRITE_TILE_SIZE);
            if x_start >= x_end || y_start >= y_end {
                continue;
            }
            for gy in y_start..y_end {
                let src_off = ((gy - oy) * SPRITE_TILE_SIZE + (x_start - ox)) * bpp;
                let dst_off = ((gy - min_y) * cw + (x_start - min_x)) * bpp;
                let row_bytes = (x_end - x_start) * bpp;
                out[dst_off..dst_off + row_bytes]
                    .copy_from_slice(&px[src_off..src_off + row_bytes]);
            }
        }
        let mut cel = Map::new();
        cel.insert("x".into(), json!(min_x));
        cel.insert("y".into(), json!(min_y));
        cel.insert("w".into(), json!(cw));
        cel.insert("h".into(), json!(ch));
        cel.insert(
            "data".into(),
            Value::String(B64.encode(rle_encode(&out, bpp))),
        );
        return Some(Value::Object(cel));
    }
    if let Some(l) = link {
        return Some(json!({"link": l}));
    }
    if let Some(r) = raw {
        return Some(r.clone());
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rle_round_trip_indexed_and_rgba() {
        let indexed = vec![0, 0, 0, 1, 2, 3, 3, 3, 3, 4];
        let enc = rle_encode(&indexed, 1);
        assert_eq!(rle_decode(&enc, 1, indexed.len()).unwrap(), indexed);

        let rgba = vec![255, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 0, 0];
        let enc4 = rle_encode(&rgba, 4);
        assert_eq!(rle_decode(&enc4, 4, 4).unwrap(), rgba);
    }

    #[test]
    fn split_and_stitch_preserves_exact_cel_across_tiles() {
        // 32x16 canvas with pixels in tile (0,0) at (2,3) and tile (1,0) at (20,5)
        let mut px = vec![0u8; 19 * 3];
        px[0] = 5; // (2, 3) -> rel (0, 0)
        px[2 * 19 + 18] = 7; // (20, 5) -> rel (18, 2)
        let cel = json!({
            "x": 2,
            "y": 3,
            "w": 19,
            "h": 3,
            "data": B64.encode(rle_encode(&px, 1))
        });
        let SplitCel::Tiles(tiles) = split_cel(&cel, 1, Some(0)).unwrap() else {
            panic!("expected tiles");
        };
        assert_eq!(tiles.len(), 2);
        assert!(tiles.contains_key("0,0"));
        assert!(tiles.contains_key("1,0"));

        let rebuilt = stitch_cel(&tiles, None, None, 1, Some(0), Some(32), Some(16)).unwrap();
        assert_eq!(rebuilt, cel);
    }

    #[test]
    fn non_zero_transparent_index_round_trips() {
        let px = vec![0u8, 2, 0]; // transparent index is 2, so index 0 is opaque
        let cel = json!({
            "x": 1,
            "y": 1,
            "w": 3,
            "h": 1,
            "data": B64.encode(rle_encode(&px, 1))
        });
        let SplitCel::Tiles(tiles) = split_cel(&cel, 1, Some(2)).unwrap() else {
            panic!("expected tiles");
        };
        let rebuilt = stitch_cel(&tiles, None, None, 1, Some(2), Some(16), Some(16)).unwrap();
        assert_eq!(rebuilt, cel);
    }
}
