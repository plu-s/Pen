//! Pure display geometry, ported from `shared/displays.ts`. Coordinates are
//! screen-space DIPs on all platforms.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct DisplayRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Width of the dismissal band along the whole virtual desktop's outer edge.
pub const DRAG_OUT_EDGE_PX: f64 = 18.0;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct StageOuterEdges {
    pub left: bool,
    pub top: bool,
    pub right: bool,
    pub bottom: bool,
}

pub fn rect_contains_point(rect: &DisplayRect, x: f64, y: f64) -> bool {
    x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height
}

fn has_display_beyond(others: &[DisplayRect], x: f64, y: f64) -> bool {
    others.iter().any(|other| rect_contains_point(other, x, y))
}

pub fn stage_outer_edges(rect: &DisplayRect, others: &[DisplayRect]) -> StageOuterEdges {
    let centre_y = rect.y + rect.height / 2.0;
    let centre_x = rect.x + rect.width / 2.0;
    StageOuterEdges {
        left: !has_display_beyond(others, rect.x - 1.0, centre_y),
        top: !has_display_beyond(others, centre_x, rect.y - 1.0),
        right: !has_display_beyond(others, rect.x + rect.width, centre_y),
        bottom: !has_display_beyond(others, centre_x, rect.y + rect.height),
    }
}

pub fn is_point_at_outer_edge(
    x: f64,
    y: f64,
    rect: &DisplayRect,
    outer_edges: &StageOuterEdges,
    band: f64,
) -> bool {
    (outer_edges.left && x <= rect.x + band)
        || (outer_edges.top && y <= rect.y + band)
        || (outer_edges.right && x >= rect.x + rect.width - band)
        || (outer_edges.bottom && y >= rect.y + rect.height - band)
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

pub fn nearest_display<'a, T: HasBounds>(displays: &'a [T], point: Point) -> Option<&'a T> {
    let mut best: Option<&'a T> = None;
    let mut best_distance = f64::INFINITY;
    for display in displays {
        let bounds = display.bounds();
        let dx = if point.x < bounds.x {
            bounds.x - point.x
        } else if point.x >= bounds.x + bounds.width {
            point.x - (bounds.x + bounds.width)
        } else {
            0.0
        };
        let dy = if point.y < bounds.y {
            bounds.y - point.y
        } else if point.y >= bounds.y + bounds.height {
            point.y - (bounds.y + bounds.height)
        } else {
            0.0
        };
        let distance = dx * dx + dy * dy;
        if distance < best_distance {
            best = Some(display);
            best_distance = distance;
        }
    }
    best
}

pub trait HasBounds {
    fn bounds(&self) -> DisplayRect;
    fn display_id(&self) -> i64;
}

#[derive(Debug, Clone, Copy)]
pub struct DropDisplay {
    pub id: i64,
    pub bounds: DisplayRect,
}

impl HasBounds for DropDisplay {
    fn bounds(&self) -> DisplayRect {
        self.bounds
    }
    fn display_id(&self) -> i64 {
        self.id
    }
}

pub struct BeastDropInput {
    pub pointer: Point,
    pub body: Option<Point>,
    pub displays: Vec<DropDisplay>,
    pub current_display_id: Option<i64>,
    pub remove_band: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum BeastDropResolution {
    Removed,
    Kept { display_id: i64, spawn: Point },
    Moved { display_id: i64, spawn: Point },
}

pub fn resolve_beast_drop(input: &BeastDropInput) -> Option<BeastDropResolution> {
    let pointer_display = nearest_display(&input.displays, input.pointer)?;
    let others: Vec<DisplayRect> = input
        .displays
        .iter()
        .filter(|display| display.id != pointer_display.id)
        .map(|display| display.bounds)
        .collect();
    let edges = stage_outer_edges(&pointer_display.bounds, &others);
    if is_point_at_outer_edge(
        input.pointer.x,
        input.pointer.y,
        &pointer_display.bounds,
        &edges,
        input.remove_band,
    ) {
        return Some(BeastDropResolution::Removed);
    }
    let spawn = input.body.unwrap_or(input.pointer);
    let target = nearest_display(&input.displays, spawn)?;
    if Some(target.id) == input.current_display_id {
        Some(BeastDropResolution::Kept {
            display_id: target.id,
            spawn,
        })
    } else {
        Some(BeastDropResolution::Moved {
            display_id: target.id,
            spawn,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rect_contains_left_top_not_right_bottom() {
        let rect = DisplayRect { x: 100.0, y: 50.0, width: 200.0, height: 100.0 };
        assert!(rect_contains_point(&rect, 100.0, 50.0));
        assert!(rect_contains_point(&rect, 299.0, 149.0));
        assert!(!rect_contains_point(&rect, 300.0, 100.0));
        assert!(!rect_contains_point(&rect, 200.0, 150.0));
        assert!(!rect_contains_point(&rect, 99.0, 100.0));
    }

    #[test]
    fn marks_single_display_edges_outer() {
        let primary = DisplayRect { x: 0.0, y: 0.0, width: 1920.0, height: 1080.0 };
        assert_eq!(
            stage_outer_edges(&primary, &[]),
            StageOuterEdges { left: true, top: true, right: true, bottom: true }
        );
    }

    #[test]
    fn opens_shared_edge_between_side_by_side_displays() {
        let primary = DisplayRect { x: 0.0, y: 0.0, width: 1920.0, height: 1080.0 };
        let right = DisplayRect { x: 1920.0, y: 0.0, width: 1280.0, height: 720.0 };
        assert_eq!(
            stage_outer_edges(&primary, &[right]),
            StageOuterEdges { left: true, top: true, right: false, bottom: true }
        );
        assert_eq!(
            stage_outer_edges(&right, &[primary]),
            StageOuterEdges { left: false, top: true, right: true, bottom: true }
        );
    }

    #[test]
    fn resolves_drop_on_outer_edge_as_removed() {
        let displays = vec![
            DropDisplay { id: 1, bounds: DisplayRect { x: 0.0, y: 0.0, width: 1920.0, height: 1080.0 } },
            DropDisplay { id: 2, bounds: DisplayRect { x: 1920.0, y: 0.0, width: 1280.0, height: 720.0 } },
        ];
        let on_edge = resolve_beast_drop(&BeastDropInput {
            pointer: Point { x: 3199.0, y: 200.0 },
            body: None,
            displays: displays.clone(),
            current_display_id: Some(2),
            remove_band: DRAG_OUT_EDGE_PX,
        });
        assert_eq!(on_edge, Some(BeastDropResolution::Removed));
        // Internal boundary: moved to the neighbouring display.
        let across = resolve_beast_drop(&BeastDropInput {
            pointer: Point { x: 1925.0, y: 200.0 },
            body: Some(Point { x: 1925.0, y: 200.0 }),
            displays,
            current_display_id: Some(1),
            remove_band: DRAG_OUT_EDGE_PX,
        });
        assert!(matches!(
            across,
            Some(BeastDropResolution::Moved { display_id: 2, .. })
        ));
    }
}
