//! Local Linux Vulkan vs vello_cpu benchmark for ADR 0026 (Phase 1 spike).
//!
//! Run with:
//!   cargo run --manifest-path crates/render/Cargo.toml --release --features native-gpu --example bench_native_gpu

use paprika_render::cpu::CpuRenderer;
use paprika_render::native_gpu::NativeGpuRenderer;
use paprika_render::scene::{self, STRIDE};
use paprika_render::text::Fonts;
use std::time::Instant;
use vello::kurbo::Affine;

fn read_rss_mib() -> f64 {
    let Ok(s) = std::fs::read_to_string("/proc/self/status") else {
        return 0.0;
    };
    for line in s.lines() {
        if let Some(rest) = line.strip_prefix("VmRSS:") {
            let kb: f64 = rest
                .split_whitespace()
                .next()
                .and_then(|v| v.parse().ok())
                .unwrap_or(0.0);
            return kb / 1024.0;
        }
    }
    0.0
}

fn percentile(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let idx = ((sorted.len() as f64 * p).ceil() as usize)
        .saturating_sub(1)
        .min(sorted.len() - 1);
    sorted[idx]
}

fn build_worst_case_2000() -> (Vec<f32>, String, String, String) {
    // 2,000 mixed nodes: clipped frames, rounded cards with shadows/strokes, ellipses, linear gradients, vector paths.
    let mut data = Vec::with_capacity(2000 * STRIDE);
    let mut paths = Vec::new();
    let gradients = [
        "linear 135 0.5 0.5 0|0 0.22 0.45 0.95 1|1 0.58 0.25 0.92 1",
        "radial 0 0.5 0.5 0.5|0 0.98 0.55 0.22 1|1 0.85 0.2 0.35 0.9",
    ];

    let cols = 40usize;
    for i in 0..2000usize {
        let col = (i % cols) as f32;
        let row = (i / cols) as f32;
        let x = col * 72.0 + 16.0;
        let y = row * 56.0 + 16.0;
        let mut c = [0.0f32; STRIDE];
        c[1] = x;
        c[2] = y;
        c[3] = 60.0;
        c[4] = 44.0;
        c[7] = 1.0;
        c[25] = -1.0;
        c[26] = -1.0;
        c[27] = -1.0;

        match i % 5 {
            0 => {
                // Rounded card with fill, stroke, and drop shadow.
                c[0] = 0.0;
                c[5] = 8.0;
                c[8] = 0.98;
                c[9] = 0.98;
                c[10] = 0.99;
                c[11] = 1.0;
                c[12] = 1.0;
                c[13] = 0.82;
                c[14] = 0.84;
                c[15] = 0.88;
                c[16] = 1.0;
                c[17] = 0.0;
                c[18] = 4.0;
                c[19] = 8.0;
                c[20] = 0.0;
                c[21] = 0.05;
                c[22] = 0.08;
                c[23] = 0.15;
                c[24] = 0.12;
            }
            1 => {
                // Gradient rounded rect.
                c[0] = 0.0;
                c[5] = 10.0;
                c[32] = ((i % 2) + 1) as f32;
            }
            2 => {
                // Ellipse badge with stroke.
                c[0] = 1.0;
                c[3] = 40.0;
                c[4] = 40.0;
                c[8] = 0.16;
                c[9] = 0.62;
                c[10] = 0.88;
                c[11] = 0.9;
                c[12] = 2.0;
                c[13] = 0.1;
                c[14] = 0.35;
                c[15] = 0.6;
                c[16] = 1.0;
            }
            3 => {
                // Vector path icon.
                let idx = paths.len();
                paths.push("0 0 24 24 nonzero round round|M12 2L22 20H2Z".to_string());
                c[0] = 4.0;
                c[5] = idx as f32;
                c[8] = 0.92;
                c[9] = 0.36;
                c[10] = 0.25;
                c[11] = 0.95;
                c[12] = 1.5;
                c[13] = 0.45;
                c[14] = 0.12;
                c[15] = 0.08;
                c[16] = 1.0;
            }
            _ => {
                // Rotated translucent card.
                c[0] = 0.0;
                c[5] = 6.0;
                c[6] = ((i % 7) as f32 - 3.0) * 4.0;
                c[7] = 0.85;
                c[8] = 0.18;
                c[9] = 0.72;
                c[10] = 0.54;
                c[11] = 1.0;
            }
        }
        data.extend_from_slice(&c);
    }

    (data, paths.join("\n"), String::new(), gradients.join("\n"))
}

fn main() {
    let rss_start = read_rss_mib();
    let (mut data, paths, texts, gradients) = build_worst_case_2000();
    let bg = [0.95, 0.95, 0.96, 1.0];

    let mut gpu = NativeGpuRenderer::new(false);
    let info = gpu.info();
    println!("=== ADR 0026 Local Linux Vulkan Benchmark (2,000-node worst case) ===");
    println!(
        "Adapter: {} | backend={} | type={} | driver={} | supported={}",
        info.adapter_name, info.backend, info.device_type, info.driver, info.supported
    );
    if !info.supported {
        eprintln!("No hardware Vulkan adapter: {}", info.reason);
        std::process::exit(1);
    }

    let t_scene0 = Instant::now();
    gpu.set_scene(&data, &paths, &texts, &gradients, &[])
        .expect("set_scene");
    let initial_scene_ms = t_scene0.elapsed().as_secs_f64() * 1000.0;

    let parsed = scene::Scene::parse_tables(&data, &paths, &texts, &gradients);
    let fonts = Fonts::default();

    let viewports = [
        ("1440x900 (1x DPR)", 1440u32, 900u32, 1.0f64),
        ("1920x1080 (1x DPR)", 1920u32, 1080u32, 1.0f64),
        ("2880x1800 (2x DPR)", 2880u32, 1800u32, 2.0f64),
        ("3840x2160 (2x DPR)", 3840u32, 2160u32, 2.0f64),
    ];

    println!(
        "\nInitial set_scene (2,000 nodes): {:.2} ms",
        initial_scene_ms
    );
    println!(
        "\n{:<20} | {:>10} | {:>10} | {:>9} | {:>9} | {:>9} | {:>9} | {:>8}",
        "Viewport", "GPU p50", "GPU p95", "append", "submit", "readback", "CPU p95", "Speedup"
    );
    println!("{}", "-".repeat(104));

    let frames = 40usize;
    for (label, w, h, dpr) in viewports {
        // Warmup GPU pool + pipelines
        for i in 0..5 {
            let _ = gpu
                .render_view(
                    -(i as f64) * 5.0 * dpr,
                    -(i as f64) * 3.0 * dpr,
                    0.75 * dpr,
                    w,
                    h,
                    bg,
                )
                .expect("gpu warmup");
        }

        let mut gpu_totals = Vec::with_capacity(frames);
        let mut appends = Vec::with_capacity(frames);
        let mut submits = Vec::with_capacity(frames);
        let mut readbacks = Vec::with_capacity(frames);

        for i in 0..frames {
            let tx = -(((i * 17) % 600) as f64) * dpr;
            let ty = -(((i * 11) % 400) as f64) * dpr;
            let zoom = (0.55 + (i % 10) as f64 * 0.08) * dpr;
            let t0 = Instant::now();
            let px = gpu.render_view(tx, ty, zoom, w, h, bg).expect("gpu render");
            let total_ms = t0.elapsed().as_secs_f64() * 1000.0;
            assert_eq!(px.len(), (w * h * 4) as usize);
            let t = gpu.last_timings();
            gpu_totals.push(total_ms);
            appends.push(t.append_us as f64 / 1000.0);
            submits.push(t.submit_us as f64 / 1000.0);
            readbacks.push(t.readback_us as f64 / 1000.0);
        }

        // Benchmark vello_cpu on the exact same camera sequence (15 frames to keep runtime brisk at 4K)
        let cpu_frames = if w >= 2880 { 10 } else { 20 };
        let mut cpu = CpuRenderer::new(w as u16, h as u16);
        let _ = cpu.render(&parsed, &fonts, Affine::scale(0.75 * dpr), bg);
        let mut cpu_totals = Vec::with_capacity(cpu_frames);
        for i in 0..cpu_frames {
            let tx = -(((i * 17) % 600) as f64) * dpr;
            let ty = -(((i * 11) % 400) as f64) * dpr;
            let zoom = (0.55 + (i % 10) as f64 * 0.08) * dpr;
            let t0 = Instant::now();
            let px = cpu.render(
                &parsed,
                &fonts,
                Affine::translate((tx, ty)) * Affine::scale(zoom),
                bg,
            );
            let total_ms = t0.elapsed().as_secs_f64() * 1000.0;
            assert_eq!(px.len(), (w * h * 4) as usize);
            cpu_totals.push(total_ms);
        }

        gpu_totals.sort_by(|a, b| a.total_cmp(b));
        appends.sort_by(|a, b| a.total_cmp(b));
        submits.sort_by(|a, b| a.total_cmp(b));
        readbacks.sort_by(|a, b| a.total_cmp(b));
        cpu_totals.sort_by(|a, b| a.total_cmp(b));

        let gpu_p50 = percentile(&gpu_totals, 0.50);
        let gpu_p95 = percentile(&gpu_totals, 0.95);
        let app_p50 = percentile(&appends, 0.50);
        let sub_p50 = percentile(&submits, 0.50);
        let rb_p50 = percentile(&readbacks, 0.50);
        let cpu_p95 = percentile(&cpu_totals, 0.95);
        let speedup = cpu_p95 / gpu_p95.max(0.001);

        println!(
            "{:<20} | {:>7.2} ms | {:>7.2} ms | {:>6.2} ms | {:>6.2} ms | {:>6.2} ms | {:>6.2} ms | {:>7.2}x",
            label, gpu_p50, gpu_p95, app_p50, sub_p50, rb_p50, cpu_p95, speedup
        );
    }

    // Single-node edit + set_scene + first frame @ 1920x1080
    let mut edit_latencies = Vec::with_capacity(20);
    for i in 0..20 {
        data[1] = 16.0 + (i + 1) as f32 * 2.0; // move node 0
        let t0 = Instant::now();
        let changed = gpu
            .set_scene(&data, &paths, &texts, &gradients, &[])
            .expect("edit set_scene");
        assert!(changed);
        let _ = gpu
            .render_view(-40.0, -20.0, 0.8, 1920, 1080, bg)
            .expect("edit render");
        edit_latencies.push(t0.elapsed().as_secs_f64() * 1000.0);
    }
    edit_latencies.sort_by(|a, b| a.total_cmp(b));
    println!(
        "\nSingle-node edit + set_scene + first frame (1920x1080): p50={:.2} ms, p95={:.2} ms (gate <= 16 ms)",
        percentile(&edit_latencies, 0.50),
        percentile(&edit_latencies, 0.95)
    );

    // Pixel parity check on the 2,000-node scene at 1440x900
    let parsed_edit = scene::Scene::parse_tables(&data, &paths, &texts, &gradients);
    let gpu_px = gpu
        .render_view(-40.0, -20.0, 0.8, 1440, 900, bg)
        .expect("parity gpu");
    let mut cpu = CpuRenderer::new(1440, 900);
    let cpu_px = cpu.render(
        &parsed_edit,
        &fonts,
        Affine::translate((-40.0, -20.0)) * Affine::scale(0.8),
        bg,
    );
    let mut diff_gt3 = 0usize;
    let mut diff_gt8 = 0usize;
    let mut max_diff = 0u8;
    for (a, b) in gpu_px
        .as_chunks::<4>()
        .0
        .iter()
        .zip(cpu_px.as_chunks::<4>().0.iter())
    {
        let d = a
            .iter()
            .zip(b.iter())
            .map(|(&x, &y)| x.abs_diff(y))
            .max()
            .unwrap_or(0);
        if d > max_diff {
            max_diff = d;
        }
        if d > 3 {
            diff_gt3 += 1;
        }
        if d > 8 {
            diff_gt8 += 1;
        }
    }
    let total_px = (1440 * 900) as f64;
    println!(
        "Pixel parity (2,000-node 1440x900 vs vello_cpu): >3/255={:.4}%, >8/255={:.4}%, max_diff={}",
        (diff_gt3 as f64 / total_px) * 100.0,
        (diff_gt8 as f64 / total_px) * 100.0,
        max_diff
    );

    let rss_end = read_rss_mib();
    println!(
        "Process RSS: start={:.1} MiB, end={:.1} MiB, delta=+{:.1} MiB",
        rss_start,
        rss_end,
        (rss_end - rss_start).max(0.0)
    );
}
