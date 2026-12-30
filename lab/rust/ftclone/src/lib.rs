// Reproduce the JavaScript rasterizer in Rust. The shared JavaScript
// implementation lives in engine/ftraster.js with wrappers in ftclone/.
//
//   fixed.rs  26.6 and 16.16 fixed-point operations
//   ttf.rs    TrueType outlines and character lookup
//   cff.rs    Type 2 charstrings and cubic contours
//   grays.rs  scaling and smooth rasterization
//
// Use JavaScript as the reference because its output was checked against
// MuPDF fillText. Keep raw outline points as f64 so composite transforms
// round in the same way, including factors of readInt16 / 16384.
//
// Run npm run rust:certify and check for zero differences before using
// the results. Its 3,000 seeded combinations cover composite TrueType
// outlines, fractional em64 sizes and CFF.
pub mod cff;
pub mod fixed;
pub mod grays;
pub mod ttf;

pub use grays::{bbox_at, render, Face, Raster, Scaled};

#[derive(Clone, Copy, Debug)]
pub struct RawPt {
    pub x: f64,
    pub y: f64,
    pub on: bool,
}

/// One CFF/Type2 path segment (lines + CUBIC beziers, charstring units).
#[derive(Clone, Copy, Debug)]
pub enum CffSeg {
    Line { x: f64, y: f64 },
    Cubic { c1x: f64, c1y: f64, c2x: f64, c2y: f64, x: f64, y: f64 },
}

#[derive(Clone, Debug)]
pub struct CffContour {
    pub sx: f64,
    pub sy: f64,
    pub segs: Vec<CffSeg>,
}

#[derive(Debug)]
pub enum FontError {
    Io(std::io::Error),
    Parse(String),
}

impl std::fmt::Display for FontError {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self {
            FontError::Io(e) => write!(f, "{e}"),
            FontError::Parse(s) => write!(f, "{s}"),
        }
    }
}

impl From<std::io::Error> for FontError {
    fn from(e: std::io::Error) -> Self { FontError::Io(e) }
}

pub(crate) fn err(msg: impl Into<String>) -> FontError { FontError::Parse(msg.into()) }
