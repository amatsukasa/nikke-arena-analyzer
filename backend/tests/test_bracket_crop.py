import unittest

import cv2
import numpy as np

from services.bracket_crop import refine_card
from services.bracket_image import load_screenshot, outer_regions, refined_regions
from test_bulk_players import screenshot


class BracketCropTest(unittest.TestCase):
    def test_order_and_slot_positions_are_preserved(self):
        pixels = load_screenshot(screenshot(), "image/png")
        anchors = [(position, side, row) for position, side, row, _ in outer_regions(pixels)]
        refinements = refined_regions(pixels)
        self.assertEqual(anchors, [(r.position, r.side, r.row) for r in refinements])
        self.assertEqual(list(range(1, 9)), [r.position for r in refinements])

    def test_offset_circle_are_localized_on_both_sides(self):
        image = np.full((220, 400, 3), 223, dtype=np.uint8)
        cv2.rectangle(image, (92, 83), (190, 140), (55, 50, 80), -1)
        cv2.circle(image, (77, 109), 22, (38, 39, 44), -1)
        cv2.circle(image, (77, 109), 22, (198, 155, 87), 2)
        cv2.putText(image, "Nikke", (100, 111), cv2.FONT_HERSHEY_SIMPLEX, .45, (255, 255, 255), 1)
        old_icon = (47, 72, 95, 120)
        for side in ("left", "right"):
            width = image.shape[1]
            result = refine_card(image, 1, side, 1, old_icon)
            self.assertTrue(result.icon_detected)
            self.assertLess(abs((result.icon[1] + result.icon[3])/2 - 109), 4)
            self.assertLess(abs((result.icon[0] + result.icon[2])/2 - (77 if side == "left" else width-77)), 5)
            image = cv2.flip(image, 1)
            old_icon = (width-old_icon[2], old_icon[1], width-old_icon[0], old_icon[3])

    def test_missing_geometry_reports_review_and_keeps_previous_boxes(self):
        icon = (25, 40, 65, 80)
        rgb = np.full((200, 250, 3), 192, dtype=np.uint8)
        result = refine_card(rgb, 1, "left", 1, icon)
        self.assertFalse(result.icon_detected)
        self.assertEqual(result.icon, icon)
