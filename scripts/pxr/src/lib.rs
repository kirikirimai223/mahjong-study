//! One kyoku's mjai events and a seat in, every decision of the seat as the policy's input arrays out.
//! Output: u32 header length, the JSON header, padding to 4, then each decision's arrays (one layout for all).
use pxr_rs::play::batch::{Layout, Sizes};
use pxr_rs::play::seats::Seats;
use pxr_rs::yamawake::external::{observation_from_base64, replay_all};
use serde_json::{Value, json};

const ROOM: Sizes = Sizes { m: 1, u: 1, e: 192, t: 160 };

pub fn prepare(input: &str) -> Result<Vec<u8>, String> {
    let v: Value = serde_json::from_str(input).map_err(|e| e.to_string())?;
    let events = v["events"].as_array().ok_or("events")?;
    let seat = v["seat"].as_u64().filter(|&s| s < 4).ok_or("seat")? as usize;
    let rep = replay_all(events);
    let view = rep["views"][seat].as_array().cloned().unwrap_or_default();
    let l = Layout::new(ROOM);
    let mut seats = Seats::new(1, 1, 0, 1 << 40)?;
    let (mut out, mut heads, mut seen) = (Vec::<u8>::new(), Vec::new(), 0usize);
    let mut buf = vec![0u32; l.bytes.div_ceil(4)];
    for d in rep["decisions"].as_array().into_iter().flatten() {
        if d["seat"].as_u64() != Some(seat as u64) {
            continue;
        }
        let n = d["n_events"].as_u64().ok_or("n_events")? as usize;
        let mut lines: Vec<String> = view[seen..n].iter().map(Value::to_string).collect();
        if seen == 0 {
            lines.insert(0, json!({"type": "start_game", "id": seat}).to_string());
        }
        seen = n;
        let obs = observation_from_base64(d["obs"].as_str().ok_or("obs")?, &view[..n])?;
        let legal = obs.legal_actions_method();
        if seats.add(0, seat, &lines, legal, obs.drawn_tile)?.is_some() {
            continue;                                   // nothing to choose
        }
        buf.fill(0);
        let c = unsafe { seats.collect(buf.as_mut_ptr().cast(), &l)? }.ok_or("no batch")?;
        let bytes = unsafe { std::slice::from_raw_parts(buf.as_ptr().cast::<u8>(), l.bytes) };
        let at = l.table().iter().find(|t| t.0 == "legal").ok_or("legal")?.2;
        // any move but a riichi, which would force the next discard: the log decides what follows
        let a = (0..121).find(|&i| bytes[at + i] != 0 && !(37..74).contains(&i));
        let a = a.or_else(|| (0..121).find(|&i| bytes[at + i] != 0)).ok_or("no legal action")?;
        seats.apply(&[a as i32])?;
        while unsafe { seats.collect(buf.as_mut_ptr().cast(), &l)? }.is_some() {}
        let bytes = unsafe { std::slice::from_raw_parts(buf.as_ptr().cast::<u8>(), l.bytes) };
        out.extend_from_slice(bytes);
        heads.push(json!({"event": d["event"], "kind": d["kind"], "move": d["move"], "legal": d["legal"], "n_events": c.sizes.e,
                          "n_trans": c.sizes.t, "fresh": c.fresh}));
    }
    let table: Vec<Value> = l.table().iter().map(|(n, t, o, s, _)| json!([n, t, o, s])).collect();
    let head = json!({"bytes": l.bytes, "table": table, "decisions": heads, "error": rep["error"]}).to_string();
    let mut r = (head.len() as u32).to_le_bytes().to_vec();
    r.extend_from_slice(head.as_bytes());
    r.resize(r.len().next_multiple_of(4), 0);
    r.extend(out);
    Ok(r)
}

#[unsafe(no_mangle)]
pub extern "C" fn pxr_alloc(n: usize) -> *mut u8 {
    Box::leak(vec![0u8; n].into_boxed_slice()).as_mut_ptr()
}
/// # Safety
/// `p` and `n` from `pxr_alloc` or a result.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pxr_free(p: *mut u8, n: usize) {
    drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(p, n)) });
}
/// The result: u32 ok (1 / 0), u32 length, then the bytes (the output, or the error's text).
/// # Safety
/// `p` points to `n` bytes of UTF-8.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pxr_prepare(p: *const u8, n: usize) -> *mut u8 {
    let s = String::from_utf8_lossy(unsafe { std::slice::from_raw_parts(p, n) });
    let (ok, body) = match prepare(&s) { Ok(b) => (1u32, b), Err(e) => (0, e.into_bytes()) };
    let mut r = Vec::with_capacity(8 + body.len());
    r.extend(ok.to_le_bytes());
    r.extend((body.len() as u32).to_le_bytes());
    r.extend(body);
    Box::leak(r.into_boxed_slice()).as_mut_ptr()
}

/// Fixed bytes: nothing here needs real randomness (the replayed walls are laid out from the log).
#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
unsafe extern "Rust" fn __getrandom_v03_custom(dest: *mut u8, len: usize) -> Result<(), getrandom::Error> {
    unsafe { std::ptr::write_bytes(dest, 0x5a, len) };
    Ok(())
}
