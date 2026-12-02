//! Batch speed check: `cargo run --release --example bench -- <in_dir> <out_dir> [jpg|png|webp]`
use rayon::prelude::*;
use spillover_lib::imaging::{self, EncodeOptions, Format, Op};
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (input, output) = (&args[1], &args[2]);
    let format = match args.get(3).map(String::as_str) {
        Some("png") => Format::Png,
        Some("webp") => Format::Webp,
        _ => Format::Jpg,
    };
    std::fs::create_dir_all(output).unwrap();
    let files: Vec<_> = std::fs::read_dir(input).unwrap().flatten().map(|e| e.path()).filter(|p| imaging::is_supported(p)).collect();
    let op = Op::Crop { crop: None, width: 1080, height: 1350 };
    let opts = EncodeOptions { format, quality: 90, srgb: true };
    let t = Instant::now();
    let ok = files
        .par_iter()
        .filter(|p| {
            let dst = std::path::Path::new(output).join(p.file_stem().unwrap()).with_extension(format.ext());
            imaging::process(p, &[dst], &op, &Default::default(), &opts).is_ok()
        })
        .count();
    let s = t.elapsed().as_secs_f64();
    println!("{ok}/{} images in {s:.2}s ({:.1} img/s) on {} threads", files.len(), files.len() as f64 / s, rayon::current_num_threads());
}
