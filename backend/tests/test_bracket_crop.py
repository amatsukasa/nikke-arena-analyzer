import unittest

import cv2
import numpy as np

from services.bracket_crop import refine_card
from services.bracket_image import join_recognized_words, load_screenshot, outer_regions, refined_regions
from test_bulk_players import screenshot


class BracketCropTest(unittest.TestCase):
    def test_order_and_slot_positions_are_preserved(self):
        pixels = load_screenshot(screenshot(), "image/png")
        anchors = [(position, side, row) for position, side, row, _, _ in outer_regions(pixels)]
        refinements = refined_regions(pixels)
        self.assertEqual(anchors, [(r.position, r.side, r.row) for r in refinements])
        self.assertEqual(list(range(1, 9)), [r.position for r in refinements])

    def test_offset_circle_and_name_line_are_localized_on_both_sides(self):
        image = np.full((220, 400, 3), 223, dtype=np.uint8)
        cv2.rectangle(image, (92, 83), (190, 140), (55, 50, 80), -1)
        cv2.circle(image, (77, 109), 22, (38, 39, 44), -1)
        cv2.circle(image, (77, 109), 22, (198, 155, 87), 2)
        cv2.putText(image, "Nikke", (100, 111), cv2.FONT_HERSHEY_SIMPLEX, .45, (255, 255, 255), 1)
        old_icon, old_name = (47, 72, 95, 120), (96, 90, 189, 128)
        for side in ("left", "right"):
            width = image.shape[1]
            result = refine_card(image, 1, side, 1, old_icon, old_name, True)
            self.assertTrue(result.icon_detected)
            self.assertTrue(result.name_detected)
            self.assertLess(abs((result.icon[1] + result.icon[3])/2 - 109), 4)
            self.assertLess(abs((result.icon[0] + result.icon[2])/2 - (77 if side == "left" else width-77)), 5)
            self.assertLess(result.name[3] - result.name[1], old_name[3]-old_name[1])
            image = cv2.flip(image, 1)
            old_icon = (width-old_icon[2], old_icon[1], width-old_icon[0], old_icon[3])
            old_name = (width-old_name[2], old_name[1], width-old_name[0], old_name[3])

    def test_name_spacing_uses_glyph_spacing_and_preserves_latin_words(self):
        pieces = [("星", 92, 0, 20, 20), ("舟", 91, 23, 21, 21),
                  ("猫", 95, 60, 19, 20), ("Tea", 88, 85, 20, 22), ("Fox", 89, 108, 20, 23)]
        self.assertEqual(join_recognized_words(pieces, True), "星舟 猫 Tea Fox")
        self.assertEqual(join_recognized_words(pieces, False), "星 舟 猫 Tea Fox")

    def test_missing_geometry_reports_review_and_keeps_previous_boxes(self):
        icon = (25, 40, 65, 80)
        name = (70, 45, 155, 75)
        rgb = np.full((200, 250, 3), 192, dtype=np.uint8)
        result = refine_card(rgb, 1, "left", 1, icon, name, True)
        self.assertFalse(result.icon_detected)
        self.assertFalse(result.name_detected)
        self.assertEqual(result.icon, icon)
        self.assertEqual(result.name, name)
