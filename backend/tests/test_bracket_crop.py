import unittest
from unittest.mock import patch

import cv2
import numpy as np

from services.bracket_crop import refine_card
from services.bracket_image import BracketImageError, load_screenshot, outer_regions, refined_regions
from test_bulk_players import screenshot


def dark_portrait_bracket(width, height, top_fraction, missing=None, right_shift=0):
    dark_gradient = np.linspace(20, 55, height, dtype=np.uint8)
    image = np.broadcast_to(dark_gradient[:, None, None], (height, width, 3)).copy()
    left, radius = round(width * .095), round(width * .047)
    rows = [round(height * top_fraction + width * .22 * row) for row in (0, 1, 3, 4)]
    for side, x in (("left", left), ("right", width - left)):
        for row, y in enumerate(rows):
            if (side, row) == missing:
                continue
            if side == "right":
                y += right_shift
            direction = 1 if side == "left" else -1
            end = x + direction * round(width * .18)
            cv2.rectangle(image, (min(x, end), y - radius // 2),
                          (max(x, end), y + radius // 2), (104, 66, 141), -1)
            face = 139 + row * 18
            cv2.circle(image, (x, y), radius, (face, face, face), -1)
            cv2.circle(image, (x, y), radius, (217, 222, 182), 2)
    return image, left, rows


class BracketCropTest(unittest.TestCase):
    def test_order_and_slot_positions_are_preserved(self):
        pixels = load_screenshot(screenshot(), "image/png")
        anchors = [(position, side, row) for position, side, row, _ in outer_regions(pixels)]
        refinements = refined_regions(pixels)
        self.assertEqual(anchors, [(r.position, r.side, r.row) for r in refinements])
        self.assertEqual(list(range(1, 9)), [r.position for r in refinements])

    def test_detected_radii_and_fallback_share_one_square_size(self):
        pixels = load_screenshot(screenshot(), "image/png")

        radii = iter([17, 31, None] * 2 + [17, 31])

        def detect(_gray, estimate, _prior_radius):
            radius = next(radii)
            return None if radius is None else (*estimate, radius)

        with patch("services.bracket_crop._find_avatar", side_effect=detect):
            regions = refined_regions(pixels)
        self.assertEqual([r.icon_detected for r in regions], [True, True, False] * 2 + [True, True])
        size = round(800 * .142)
        for region in regions:
            x1, y1, x2, y2 = region.icon
            self.assertEqual((x2 - x1, y2 - y1), (size, size))

    def test_dark_portrait_finds_outer_avatars_at_different_scales_and_heights(self):
        order = [("left", 1), ("left", 2), ("right", 1), ("right", 2),
                 ("left", 3), ("left", 4), ("right", 3), ("right", 4)]
        for width, height, offset in ((720, 1550, .38), (900, 2200, .41)):
            with self.subTest(width=width, height=height):
                pixels, left, rows = dark_portrait_bracket(width, height, offset)
                regions = refined_regions(pixels)
                self.assertEqual([(r.side, r.row) for r in regions], order)
                self.assertEqual([r.position for r in regions], list(range(1, 9)))
                for region in regions:
                    x1, y1, x2, y2 = region.icon
                    expected_x = left if region.side == "left" else width - left
                    self.assertTrue(region.icon_detected)
                    self.assertAlmostEqual((x1 + x2) / 2, expected_x, delta=width * .025)
                    self.assertAlmostEqual((y1 + y2) / 2, rows[region.row - 1], delta=width * .025)

    def test_dark_portrait_rejects_a_missing_avatar_even_with_the_opposite_side_present(self):
        pixels, _, _ = dark_portrait_bracket(720, 1550, .39, missing=("right", 3))
        with self.assertRaises(BracketImageError):
            refined_regions(pixels)

    def test_dark_portrait_rejects_black_and_misaligned_avatar_rows(self):
        for pixels in (
            np.zeros((1550, 720, 3), dtype=np.uint8),
            dark_portrait_bracket(720, 1550, .39, right_shift=72)[0],
        ):
            with self.assertRaises(BracketImageError):
                refined_regions(pixels)

    def test_portrait_rejects_a_foreground_modal_over_the_bracket(self):
        for pixels in (
            dark_portrait_bracket(720, 1550, .39)[0],
            np.minimum(load_screenshot(screenshot(), "image/png"), 190),
        ):
            self.assertEqual(len(refined_regions(pixels)), 8)
            height, width = pixels.shape[:2]
            cv2.rectangle(pixels, (round(width * .24), round(height * .45)),
                          (round(width * .80), round(height * .69)), (234, 234, 234), -1)
            with self.assertRaises(BracketImageError):
                refined_regions(pixels)

    def test_offset_circle_are_localized_on_both_sides(self):
        image = np.full((220, 400, 3), 223, dtype=np.uint8)
        cv2.rectangle(image, (92, 83), (190, 140), (55, 50, 80), -1)
        cv2.circle(image, (77, 109), 22, (38, 39, 44), -1)
        cv2.circle(image, (77, 109), 22, (198, 155, 87), 2)
        cv2.putText(image, "Nikke", (100, 111), cv2.FONT_HERSHEY_SIMPLEX, .45, (255, 255, 255), 1)
        old_icon = (47, 72, 95, 120)
        for side in ("left", "right"):
            width = image.shape[1]
            result = refine_card(image, 1, side, 1, old_icon, icon_size=49)
            self.assertTrue(result.icon_detected)
            x1, y1, x2, y2 = result.icon
            self.assertEqual((x2 - x1, y2 - y1), (49, 49))
            self.assertLess(abs((result.icon[1] + result.icon[3])/2 - 109), 4)
            self.assertLess(abs((result.icon[0] + result.icon[2])/2 - (77 if side == "left" else width-77)), 5)
            image = cv2.flip(image, 1)
            old_icon = (width-old_icon[2], old_icon[1], width-old_icon[0], old_icon[3])

    def test_missing_geometry_reports_review_and_keeps_anchor_center(self):
        icon = (25, 40, 65, 80)
        rgb = np.full((200, 250, 3), 192, dtype=np.uint8)
        result = refine_card(rgb, 1, "left", 1, icon, icon_size=48)
        self.assertFalse(result.icon_detected)
        self.assertEqual(result.icon, (21, 36, 69, 84))
