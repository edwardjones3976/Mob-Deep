use std::{env, fs, path::PathBuf};

fn main() {
    let src = "../Mob-Deep Portable.html";
    println!("cargo:rerun-if-changed={src}");
    let page = fs::read_to_string(src).expect("Portable and desktop must remain together")
        .replace("\r\n", "\n");
    let seed = page.split_once(r#"<script id="catalog" type="application/json">"#)
        .and_then(|(_, tail)| tail.split_once("</script>")).expect("Missing catalog").0;
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    fs::write(out.join("catalog.json"), seed).unwrap();
    #[cfg(feature = "desktop")]
    make_desktop(&page);
}

#[cfg(feature = "desktop")]
fn make_desktop(page: &str) {
    // Keep one source of UI behavior. Tauri applies its own CSP to local assets.
    let (head, tail) = page.split_once("<script>\n").expect("Missing script");
    let (app, end) = tail.split_once("</script>").unwrap();
    assert!(app.contains("const DESKTOP=false"));
    let script = app.replace("const DESKTOP=false", "const DESKTOP=true")
        .replace("Mob-Deep Portable", "Mob-Deep Desktop");
    let head = head.lines().filter(|l| !l.starts_with("<meta http-equiv=")).collect::<Vec<_>>()
        .join("\n").replace("Mob-Deep Portable", "Mob-Deep Desktop");
    let html = format!("{head}\n<script src=\"app.js\"></script>{end}");
    fs::create_dir_all("web").unwrap();
    fs::write("web/app.js", script).unwrap();
    fs::write("web/index.html", html).unwrap();
    icons();
    tauri_build::build();
}

#[cfg(feature = "desktop")]
fn icons() {
    fs::create_dir_all("icons").unwrap();
    let sizes = [32u32,16,24,48,64,256];
    let mut ico = vec![0,0,1,0,6,0];
    let mut images = Vec::new();
    for size in sizes {
        let mut pixels = Vec::new();
        for y in 0..size {
            for x in 0..size {
                let x = (x*32/size) as i32;
                let y = (y*32/size) as i32;
                let d = (x-16).abs();
                let mark = (6..=25).contains(&y) &&
                    ((7..=10).contains(&d) || (d<=8 && (15..=20).contains(&(d+y))));
                let edge = (d-9).max(0).pow(2)+((y-16).abs()-9).max(0).pow(2)>49;
                pixels.extend_from_slice(if edge {&[0u8;4]} else if mark {&[255;4]} else {&[236,91,50,255]});
            }
        }
        let mut bytes = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut bytes, size, size);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            encoder.write_header().unwrap().write_image_data(&pixels).unwrap();
        }
        if size==256 { fs::write("icons/icon.png",&bytes).unwrap(); }
        ico.extend([size as u8,size as u8,0,0,1,0,32,0]);
        ico.extend((bytes.len() as u32).to_le_bytes());
        ico.extend((102u32+images.len() as u32).to_le_bytes());
        images.extend(bytes);
    }
    ico.extend(images);
    fs::write("icons/icon.ico", ico).unwrap();
}
