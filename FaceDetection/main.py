#!/usr/bin/env python3
"""
Secure Local Face ID — Desktop Control Console (PyQt6)
======================================================
100% offline desktop console for:
  - 4K live student face registration with 4-layer anti-spoofing & randomized liveness
    (blocks printed photos, phone screens, and pre-recorded videos — real person only)
  - Dual room CCTV recognition sharing one RTX 3050 CUDA engine + Ryzen CPU threads
  - AES-256-GCM encrypted biometric vault & SHA-256 local model verification

Run directly in VS Code (`python main.py`). Zero open ports, zero cloud calls.
"""

from __future__ import annotations

import gc
import json
import logging
import os
import sys
import threading
import time
from pathlib import Path
from typing import Any, Optional

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import numpy as np
from PyQt6.QtCore import QByteArray, QEvent, QPointF, QRect, QRectF, QSettings, QSize, Qt, QThread, QTimer, pyqtSignal
from PyQt6.QtGui import (
    QColor,
    QFont,
    QIcon,
    QImage,
    QKeySequence,
    QPainter,
    QPainterPath,
    QPen,
    QPixmap,
    QShortcut,
)
from PyQt6.QtWidgets import (
    QApplication,
    QButtonGroup,
    QCheckBox,
    QComboBox,
    QDoubleSpinBox,
    QFileDialog,
    QFormLayout,
    QFrame,
    QHBoxLayout,
    QHeaderView,
    QInputDialog,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QMainWindow,
    QMessageBox,
    QProgressBar,
    QPushButton,
    QSizePolicy,
    QSpinBox,
    QSplitter,
    QSplitterHandle,
    QStackedWidget,
    QStatusBar,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)

import face_recognition_secure as core

logger = logging.getLogger("SecureFaceID.GUI")

LAYOUT_FILE = SCRIPT_DIR / "console_layout.ini"  # Window and panel sizes only

# ---------------------------------------------------------------------------
# Design Tokens (Graphite Ramp + Instrument Signal Colors — 4px Grid)
# ---------------------------------------------------------------------------
COLOR_SIDEBAR = "#0f0f10"
COLOR_BG = "#141415"
COLOR_CARD = "#19191b"
COLOR_RAISED = "#232325"
COLOR_WELL = "#0b0b0c"
COLOR_BORDER = "#27272a"
COLOR_BORDER_STRONG = "#3a3a3f"
COLOR_TEXT_PRIMARY = "#ededed"
COLOR_TEXT_SECONDARY = "#a1a1a6"
COLOR_TEXT_MUTED = "#85858b"
COLOR_POSITIVE = "#4cc38a"
COLOR_CAUTION = "#e5a93b"
COLOR_NEGATIVE = "#e5484d"

FONT_UI = '"Segoe UI", "Inter", sans-serif'
FONT_MONO = '"Cascadia Mono", "Consolas", monospace'

GRAPHITE_STYLESHEET = f"""
QMainWindow, QWidget {{
    background-color: {COLOR_BG};
    color: {COLOR_TEXT_PRIMARY};
    font-family: {FONT_UI};
    font-size: 13px;
    font-weight: 400;
}}
QFrame#sidebar {{
    background-color: {COLOR_SIDEBAR};
    border-right: 1px solid {COLOR_BORDER};
}}
QFrame#card {{
    background-color: {COLOR_CARD};
    border: 1px solid {COLOR_BORDER};
    border-radius: 12px;
}}
QFrame#pageHeader {{
    background-color: {COLOR_BG};
    border-bottom: 1px solid {COLOR_BORDER};
}}
QFrame#divider {{
    background-color: {COLOR_BORDER};
    max-height: 1px;
    min-height: 1px;
}}
QLabel {{
    background-color: transparent;
}}
QLabel#wordmark {{
    font-size: 16px;
    font-weight: 600;
    color: {COLOR_TEXT_PRIMARY};
}}
QLabel#sectionLabel {{
    font-size: 12px;
    font-weight: 500;
    color: {COLOR_TEXT_MUTED};
    padding-left: 8px;
}}
QLabel#pageTitle {{
    font-size: 18px;
    font-weight: 500;
    color: {COLOR_TEXT_PRIMARY};
}}
QLabel#pageSub {{
    font-size: 13px;
    color: {COLOR_TEXT_SECONDARY};
}}
QLabel#cardTitle {{
    font-size: 14px;
    font-weight: 500;
    color: {COLOR_TEXT_PRIMARY};
}}
QLabel#mutedMeta {{
    font-size: 12px;
    color: {COLOR_TEXT_MUTED};
}}
QLabel#monoMeta {{
    font-family: {FONT_MONO};
    font-size: 12px;
    color: {COLOR_TEXT_SECONDARY};
}}
QLabel#keycap {{
    font-family: {FONT_MONO};
    font-size: 11px;
    color: {COLOR_TEXT_SECONDARY};
    background-color: {COLOR_RAISED};
    border: 1px solid {COLOR_BORDER_STRONG};
    border-radius: 4px;
    padding: 2px 6px;
    max-height: 22px;
    min-height: 20px;
}}
QLabel#videoFrame {{
    background-color: {COLOR_WELL};
    border: 1px solid {COLOR_BORDER};
    border-radius: 12px;
    color: {COLOR_TEXT_MUTED};
    font-size: 13px;
}}
QLabel#guidanceBar {{
    background-color: {COLOR_CARD};
    border: 1px solid {COLOR_BORDER};
    border-radius: 8px;
    padding: 10px 14px;
    font-size: 13px;
    font-weight: 500;
    color: {COLOR_TEXT_PRIMARY};
}}
QPushButton#navBtn {{
    background-color: transparent;
    color: {COLOR_TEXT_SECONDARY};
    border: 1px solid transparent;
    border-radius: 8px;
    text-align: left;
    padding: 0px 12px;
    min-height: 36px;
    max-height: 36px;
    font-size: 14px;
    font-weight: 400;
}}
QPushButton#navBtn:hover {{
    background-color: #18181a;
    color: {COLOR_TEXT_PRIMARY};
}}
QPushButton#navBtn:checked {{
    background-color: {COLOR_RAISED};
    color: {COLOR_TEXT_PRIMARY};
    border: 1px solid {COLOR_BORDER_STRONG};
    font-weight: 500;
}}
QPushButton {{
    background-color: {COLOR_RAISED};
    color: {COLOR_TEXT_PRIMARY};
    border: 1px solid {COLOR_BORDER_STRONG};
    border-radius: 8px;
    padding: 8px 16px;
    min-height: 20px;
    font-size: 13px;
    font-weight: 500;
}}
QPushButton:hover {{
    background-color: #2c2c30;
    border-color: #4a4a50;
}}
QPushButton:pressed {{
    background-color: #1c1c1e;
}}
QPushButton:focus {{
    border-color: {COLOR_TEXT_PRIMARY};
}}
QPushButton:disabled {{
    background-color: #18181a;
    color: #525257;
    border-color: {COLOR_BORDER};
}}
QPushButton#primaryBtn {{
    background-color: {COLOR_TEXT_PRIMARY};
    color: #111112;
    border: 1px solid {COLOR_TEXT_PRIMARY};
    font-weight: 600;
}}
QPushButton#primaryBtn:hover {{
    background-color: #ffffff;
    border-color: #ffffff;
}}
QPushButton#primaryBtn:pressed {{
    background-color: #d4d4d8;
}}
QPushButton#primaryBtn:disabled {{
    background-color: #27272a;
    color: #636369;
    border-color: #27272a;
}}
QPushButton#dangerBtn {{
    background-color: transparent;
    color: {COLOR_NEGATIVE};
    border: 1px solid #4c2326;
}}
QPushButton#dangerBtn:hover {{
    background-color: #2a1517;
    border-color: {COLOR_NEGATIVE};
}}
QPushButton#dangerBtn:disabled {{
    background-color: transparent;
    color: #525257;
    border-color: {COLOR_BORDER};
}}
QLineEdit, QComboBox, QSpinBox, QDoubleSpinBox {{
    background-color: {COLOR_BG};
    color: {COLOR_TEXT_PRIMARY};
    border: 1px solid {COLOR_BORDER_STRONG};
    border-radius: 8px;
    padding: 7px 10px;
    min-height: 20px;
    selection-background-color: #3a3a3f;
}}
QLineEdit:focus, QComboBox:focus, QSpinBox:focus, QDoubleSpinBox:focus {{
    border-color: {COLOR_TEXT_PRIMARY};
}}
QLineEdit::placeholder {{
    color: {COLOR_TEXT_MUTED};
}}
QCheckBox {{
    color: {COLOR_TEXT_SECONDARY};
    spacing: 8px;
    background-color: transparent;
}}
QCheckBox::indicator {{
    width: 15px;
    height: 15px;
    border-radius: 4px;
    border: 1px solid {COLOR_BORDER_STRONG};
    background-color: {COLOR_BG};
}}
QCheckBox::indicator:hover {{
    border-color: {COLOR_TEXT_SECONDARY};
}}
QCheckBox::indicator:checked {{
    background-color: {COLOR_POSITIVE};
    border: 3px solid {COLOR_BG};
}}
QTableWidget {{
    background-color: {COLOR_CARD};
    color: {COLOR_TEXT_PRIMARY};
    border: 1px solid {COLOR_BORDER};
    border-radius: 8px;
    gridline-color: transparent;
    selection-background-color: {COLOR_RAISED};
    selection-color: {COLOR_TEXT_PRIMARY};
    outline: none;
}}
QTableWidget::item {{
    padding: 6px 8px;
    border-bottom: 1px solid {COLOR_BORDER};
}}
QTableWidget::item:selected {{
    background-color: {COLOR_RAISED};
}}
QHeaderView::section {{
    background-color: {COLOR_CARD};
    color: {COLOR_TEXT_MUTED};
    border: none;
    border-bottom: 1px solid {COLOR_BORDER};
    padding: 8px 8px;
    font-size: 12px;
    font-weight: 500;
    text-align: left;
}}
QListWidget {{
    background-color: transparent;
    border: none;
    outline: none;
}}
QListWidget::item {{
    padding: 8px 4px;
    border-bottom: 1px solid {COLOR_BORDER};
}}
QScrollBar:vertical {{
    background: transparent;
    width: 10px;
    margin: 0;
}}
QScrollBar::handle:vertical {{
    background: {COLOR_BORDER_STRONG};
    border-radius: 3px;
    min-height: 28px;
    margin: 0 2px;
}}
QScrollBar::handle:vertical:hover {{
    background: {COLOR_TEXT_MUTED};
}}
QScrollBar::add-line, QScrollBar::sub-line, QScrollBar::add-page, QScrollBar::sub-page {{
    background: none;
    border: none;
    height: 0;
}}
QToolTip {{
    background-color: {COLOR_RAISED};
    color: {COLOR_TEXT_PRIMARY};
    border: 1px solid {COLOR_BORDER_STRONG};
    padding: 4px 6px;
}}
QProgressBar {{
    border: none;
    border-radius: 3px;
    background-color: {COLOR_RAISED};
    max-height: 6px;
    min-height: 6px;
    text-align: center;
    color: transparent;
}}
QProgressBar::chunk {{
    background-color: {COLOR_POSITIVE};
    border-radius: 3px;
}}
QStatusBar {{
    background-color: {COLOR_SIDEBAR};
    color: {COLOR_TEXT_MUTED};
    border-top: 1px solid {COLOR_BORDER};
    font-size: 12px;
}}
"""


# ---------------------------------------------------------------------------
# Crisp HiDPI Vector Line Icons (16px, 1.5px stroke — Zero Emojis)
# ---------------------------------------------------------------------------
def make_line_icon(kind: str, color_hex: str = COLOR_TEXT_SECONDARY, size: int = 16) -> QIcon:
    """Draw crisp 2x HiDPI Lucide-style line icons with uniform 1.5px stroke."""
    dpr = 2
    pm = QPixmap(size * dpr, size * dpr)
    pm.setDevicePixelRatio(dpr)
    pm.fill(Qt.GlobalColor.transparent)

    p = QPainter(pm)
    p.setRenderHint(QPainter.RenderHint.Antialiasing, True)
    pen = QPen(QColor(color_hex), 1.5, Qt.PenStyle.SolidLine, Qt.PenCapStyle.RoundCap, Qt.PenJoinStyle.RoundJoin)
    p.setPen(pen)

    if kind == "brand":
        # Flat optical reticle mark (product signature)
        p.drawLine(QPointF(2.5, 5.5), QPointF(2.5, 2.5))
        p.drawLine(QPointF(2.5, 2.5), QPointF(5.5, 2.5))
        p.drawLine(QPointF(10.5, 2.5), QPointF(13.5, 2.5))
        p.drawLine(QPointF(13.5, 2.5), QPointF(13.5, 5.5))
        p.drawLine(QPointF(2.5, 10.5), QPointF(2.5, 13.5))
        p.drawLine(QPointF(2.5, 13.5), QPointF(5.5, 13.5))
        p.drawLine(QPointF(10.5, 13.5), QPointF(13.5, 13.5))
        p.drawLine(QPointF(13.5, 13.5), QPointF(13.5, 10.5))
        p.drawEllipse(QPointF(8.0, 8.0), 2.3, 2.3)
    elif kind == "monitor":
        p.drawRoundedRect(QRectF(2.0, 3.0, 12.0, 8.5), 1.5, 1.5)
        p.drawLine(QPointF(8.0, 11.5), QPointF(8.0, 14.0))
        p.drawLine(QPointF(5.5, 14.0), QPointF(10.5, 14.0))
    elif kind == "scan":
        p.drawLine(QPointF(2.5, 5.5), QPointF(2.5, 2.5))
        p.drawLine(QPointF(2.5, 2.5), QPointF(5.5, 2.5))
        p.drawLine(QPointF(10.5, 2.5), QPointF(13.5, 2.5))
        p.drawLine(QPointF(13.5, 2.5), QPointF(13.5, 5.5))
        p.drawLine(QPointF(2.5, 10.5), QPointF(2.5, 13.5))
        p.drawLine(QPointF(2.5, 13.5), QPointF(5.5, 13.5))
        p.drawLine(QPointF(10.5, 13.5), QPointF(13.5, 13.5))
        p.drawLine(QPointF(13.5, 13.5), QPointF(13.5, 10.5))
        p.drawEllipse(QPointF(8.0, 6.5), 2.0, 2.0)
        path = QPainterPath()
        path.moveTo(5.2, 11.8)
        path.quadTo(8.0, 9.6, 10.8, 11.8)
        p.drawPath(path)
    elif kind == "vault":
        path = QPainterPath()
        path.moveTo(8.0, 2.0)
        path.lineTo(13.0, 4.0)
        path.lineTo(13.0, 8.2)
        path.quadTo(13.0, 12.2, 8.0, 14.2)
        path.quadTo(3.0, 12.2, 3.0, 8.2)
        path.lineTo(3.0, 4.0)
        path.closeSubpath()
        p.drawPath(path)
        p.drawLine(QPointF(6.2, 8.0), QPointF(7.5, 9.4))
        p.drawLine(QPointF(7.5, 9.4), QPointF(10.2, 6.6))
    elif kind == "settings":
        p.drawLine(QPointF(2.5, 4.5), QPointF(13.5, 4.5))
        p.drawLine(QPointF(2.5, 8.0), QPointF(13.5, 8.0))
        p.drawLine(QPointF(2.5, 11.5), QPointF(13.5, 11.5))
        p.setBrush(QColor(COLOR_SIDEBAR))
        p.drawEllipse(QPointF(5.5, 4.5), 1.6, 1.6)
        p.drawEllipse(QPointF(10.5, 8.0), 1.6, 1.6)
        p.drawEllipse(QPointF(6.5, 11.5), 1.6, 1.6)

    elif kind in ("popout", "dock"):
        # Window outline with an arrow leaving it (popout) or coming back in (dock)
        p.drawLine(QPointF(7.0, 3.5), QPointF(3.0, 3.5))
        p.drawLine(QPointF(3.0, 3.5), QPointF(3.0, 13.0))
        p.drawLine(QPointF(3.0, 13.0), QPointF(12.5, 13.0))
        p.drawLine(QPointF(12.5, 13.0), QPointF(12.5, 9.0))
        p.drawLine(QPointF(7.5, 8.5), QPointF(13.5, 2.5))
        tip, back = (13.5, 2.5), -3.5
        if kind == "dock":
            tip, back = (7.5, 8.5), 3.5
        p.drawLine(QPointF(*tip), QPointF(tip[0] + back, tip[1]))
        p.drawLine(QPointF(*tip), QPointF(tip[0], tip[1] - back))

    elif kind == "sidebar":
        p.drawRoundedRect(QRectF(2.0, 3.0, 12.0, 10.0), 1.5, 1.5)
        p.drawLine(QPointF(6.2, 3.0), QPointF(6.2, 13.0))
    elif kind in ("expand", "shrink"):
        # Two diagonal arrows, pointing apart (expand) or at each other (shrink)
        for sx, sy in ((1, -1), (-1, 1)):
            inner = QPointF(8.0 + sx * 1.8, 8.0 + sy * 1.8)
            outer = QPointF(8.0 + sx * 5.5, 8.0 + sy * 5.5)
            p.drawLine(inner, outer)
            tip, back = (outer, -3.2) if kind == "expand" else (inner, 3.2)
            p.drawLine(tip, QPointF(tip.x() + sx * back, tip.y()))
            p.drawLine(tip, QPointF(tip.x(), tip.y() + sy * back))

    p.end()
    return QIcon(pm)


def bgr_to_qimage(frame: np.ndarray) -> QImage:
    """Wrap an OpenCV BGR frame in a QImage that owns its pixels (thread-safe)."""
    frame = np.ascontiguousarray(frame)
    h, w = frame.shape[:2]
    return QImage(frame.data, w, h, 3 * w, QImage.Format.Format_BGR888).copy()


# ---------------------------------------------------------------------------
# Reusable Instrument Widgets: StatusDot, LivenessStepRow, VideoCanvas, CameraPanel
# ---------------------------------------------------------------------------
class StatusDot(QWidget):
    """Signature 6px live instrument LED indicator (never pulses arbitrarily)."""

    def __init__(self, color_hex: str = COLOR_TEXT_MUTED, diameter: int = 8) -> None:
        super().__init__()
        self._color = QColor(color_hex)
        self._d = diameter
        self.setFixedSize(diameter + 2, diameter + 2)

    def set_color(self, color_hex: str) -> None:
        self._color = QColor(color_hex)
        self.update()

    def paintEvent(self, _event: Any) -> None:
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing, True)
        p.setPen(Qt.PenStyle.NoPen)
        p.setBrush(self._color)
        p.drawEllipse(1, 1, self._d, self._d)
        p.end()


class LivenessStepRow(QWidget):
    """One calm checklist row in the 3-step anti-spoof liveness rail."""

    def __init__(self, title: str, detail: str) -> None:
        super().__init__()
        row = QHBoxLayout(self)
        row.setContentsMargins(0, 4, 0, 4)
        row.setSpacing(10)

        self.dot = StatusDot(COLOR_BORDER_STRONG, diameter=8)
        text_col = QVBoxLayout()
        text_col.setSpacing(2)
        self.title_lbl = QLabel(title)
        self.title_lbl.setStyleSheet(f"color: {COLOR_TEXT_SECONDARY}; font-size: 13px; font-weight: 500;")
        self.detail_lbl = QLabel(detail)
        self.detail_lbl.setStyleSheet(f"color: {COLOR_TEXT_MUTED}; font-size: 12px;")
        text_col.addWidget(self.title_lbl)
        text_col.addWidget(self.detail_lbl)

        self.state_lbl = QLabel("Waiting")
        self.state_lbl.setObjectName("monoMeta")
        self.state_lbl.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
        self._shown: Optional[tuple[str, Optional[str]]] = None

        row.addWidget(self.dot, alignment=Qt.AlignmentFlag.AlignTop)
        row.addLayout(text_col, stretch=1)
        row.addWidget(self.state_lbl)

    def set_state(self, status: str, label_override: Optional[str] = None) -> None:
        """status in {'waiting', 'active', 'passed', 'blocked'}"""
        # Called for every camera frame; restyling is slow, so only do it on a change
        if self._shown == (status, label_override):
            return
        self._shown = (status, label_override)
        if status == "passed":
            self.dot.set_color(COLOR_POSITIVE)
            self.title_lbl.setStyleSheet(f"color: {COLOR_TEXT_PRIMARY}; font-size: 13px; font-weight: 500;")
            self.state_lbl.setText(label_override or "Verified")
            self.state_lbl.setStyleSheet(f"font-family: {FONT_MONO}; font-size: 12px; color: {COLOR_POSITIVE};")
        elif status == "active":
            self.dot.set_color(COLOR_CAUTION)
            self.title_lbl.setStyleSheet(f"color: {COLOR_TEXT_PRIMARY}; font-size: 13px; font-weight: 500;")
            self.state_lbl.setText(label_override or "In progress")
            self.state_lbl.setStyleSheet(f"font-family: {FONT_MONO}; font-size: 12px; color: {COLOR_CAUTION};")
        elif status == "blocked":
            self.dot.set_color(COLOR_NEGATIVE)
            self.title_lbl.setStyleSheet(f"color: {COLOR_NEGATIVE}; font-size: 13px; font-weight: 500;")
            self.state_lbl.setText(label_override or "Blocked")
            self.state_lbl.setStyleSheet(f"font-family: {FONT_MONO}; font-size: 12px; color: {COLOR_NEGATIVE};")
        else:
            self.dot.set_color(COLOR_BORDER_STRONG)
            self.title_lbl.setStyleSheet(f"color: {COLOR_TEXT_SECONDARY}; font-size: 13px; font-weight: 500;")
            self.state_lbl.setText(label_override or "Waiting")
            self.state_lbl.setStyleSheet(f"font-family: {FONT_MONO}; font-size: 12px; color: {COLOR_TEXT_MUTED};")


class GripHandle(QSplitterHandle):
    """Divider with a visible grip. Double-click restores the default sizes."""

    def __init__(self, orientation: Qt.Orientation, parent: QSplitter) -> None:
        super().__init__(orientation, parent)
        self.setAttribute(Qt.WidgetAttribute.WA_Hover, True)
        self.setToolTip("Drag to resize. Double-click to reset.")

    def paintEvent(self, _event: Any) -> None:
        sideways = self.orientation() == Qt.Orientation.Horizontal
        grip = QRectF(0, 0, 4, 40) if sideways else QRectF(0, 0, 40, 4)
        grip.moveCenter(QRectF(self.rect()).center())
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.Antialiasing, True)
        p.setPen(Qt.PenStyle.NoPen)
        p.setBrush(QColor(COLOR_TEXT_SECONDARY if self.underMouse() else COLOR_BORDER_STRONG))
        p.drawRoundedRect(grip, 2, 2)
        p.end()

    def mouseDoubleClickEvent(self, _event: Any) -> None:
        self.splitter().reset_sizes()


class GripSplitter(QSplitter):
    """Panels with draggable dividers between them and sensible default proportions."""

    def __init__(self, orientation: Qt.Orientation, proportions: tuple[int, ...]) -> None:
        super().__init__(orientation)
        self._proportions = proportions
        self._sized = False  # Set once default or remembered sizes are in place
        self.setHandleWidth(16)
        self.setChildrenCollapsible(False)

    def createHandle(self) -> QSplitterHandle:
        return GripHandle(self.orientation(), self)

    def restoreState(self, state: QByteArray) -> bool:
        self._sized = super().restoreState(state)
        return self._sized

    def showEvent(self, event: Any) -> None:
        super().showEvent(event)
        if not self._sized:
            self._apply_defaults()

    def _apply_defaults(self) -> None:
        # Exact pixels: Qt spreads any difference evenly, which would lose the proportions
        extent = self.width() if self.orientation() == Qt.Orientation.Horizontal else self.height()
        extent -= self.handleWidth() * (self.count() - 1)
        self.setSizes([extent * part // sum(self._proportions) for part in self._proportions])
        self._sized = True

    def reset_sizes(self) -> None:
        self._apply_defaults()
        self.splitterMoved.emit(0, 0)


class VideoCanvas(QLabel):
    """Recessed optical monitor viewport that always keeps the camera's aspect ratio."""

    view_changed = pyqtSignal()

    def __init__(self, placeholder: str = "Feed idle") -> None:
        super().__init__(placeholder)
        self.setObjectName("videoFrame")
        self.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.setWordWrap(True)
        self.setMargin(12)  # Text only; video fills the whole view
        self.setMinimumSize(240, 135)
        self.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Expanding)
        self._placeholder = placeholder
        self._image: Optional[QImage] = None

    def view_size(self) -> tuple[int, int]:
        """Size in real screen pixels, or (0, 0) while nobody can see the canvas."""
        if not self.isVisible() or self.window().isMinimized():
            return 0, 0
        dpr = self.devicePixelRatioF()
        return int(self.width() * dpr), int(self.height() * dpr)

    def set_frame(self, image: QImage) -> None:
        if self._image is None:
            self.setText("")
        self._image = image
        self.update()

    def clear_feed(self, message: Optional[str] = None) -> None:
        self._image = None
        self.setText(message or self._placeholder)

    def paintEvent(self, event: Any) -> None:
        super().paintEvent(event)
        if self._image is None:
            return
        area = self.rect().adjusted(1, 1, -1, -1)
        size = self._image.size().scaled(area.size(), Qt.AspectRatioMode.KeepAspectRatio)
        target = QRect(area.topLeft(), size)
        target.moveCenter(area.center())
        p = QPainter(self)
        p.setRenderHint(QPainter.RenderHint.SmoothPixmapTransform, True)
        p.drawImage(target, self._image)
        p.end()

    def resizeEvent(self, event: Any) -> None:
        super().resizeEvent(event)
        self.view_changed.emit()

    def showEvent(self, event: Any) -> None:
        super().showEvent(event)
        self.view_changed.emit()

    def hideEvent(self, event: Any) -> None:
        super().hideEvent(event)
        self.view_changed.emit()


class CameraWindow(QWidget):
    """Separate resizable window that holds one camera view until it is closed."""

    closing = pyqtSignal()

    def __init__(self, title: str, canvas: VideoCanvas) -> None:
        super().__init__(None, Qt.WindowType.Window)
        self.canvas = canvas
        self.setAttribute(Qt.WidgetAttribute.WA_StyledBackground, True)
        self.setMinimumSize(420, 280)
        self.set_title(title)

        lay = QVBoxLayout(self)
        lay.setContentsMargins(0, 0, 0, 0)
        lay.setSpacing(0)
        lay.addWidget(canvas, stretch=1)

        self.bar = QFrame()
        bar_lay = QHBoxLayout(self.bar)
        bar_lay.setContentsMargins(12, 8, 12, 8)
        bar_lay.setSpacing(12)
        self.chk_top = QCheckBox("Keep on top")
        self.chk_top.setCursor(Qt.CursorShape.PointingHandCursor)
        self.chk_top.toggled.connect(self._set_on_top)
        btn_full = QPushButton("Full screen")
        btn_full.setCursor(Qt.CursorShape.PointingHandCursor)
        btn_full.setToolTip("F11 or double-click the video. Esc leaves full screen.")
        btn_full.clicked.connect(self.toggle_full_screen)
        btn_dock = QPushButton("Return to console")
        btn_dock.setIcon(make_line_icon("dock", COLOR_TEXT_PRIMARY, 16))
        btn_dock.setCursor(Qt.CursorShape.PointingHandCursor)
        btn_dock.clicked.connect(self.close)
        bar_lay.addWidget(self.chk_top)
        bar_lay.addStretch(1)
        bar_lay.addWidget(btn_full)
        bar_lay.addWidget(btn_dock)
        lay.addWidget(self.bar)

        QShortcut(QKeySequence("F11"), self, activated=self.toggle_full_screen)
        QShortcut(QKeySequence("Esc"), self, activated=self._leave_full_screen)

    def set_title(self, title: str) -> None:
        self.setWindowTitle(f"{title} — Face ID")

    def toggle_full_screen(self) -> None:
        # XOR keeps a maximized window maximized when it leaves full screen
        self.setWindowState(self.windowState() ^ Qt.WindowState.WindowFullScreen)

    def _leave_full_screen(self) -> None:
        if self.isFullScreen():
            self.toggle_full_screen()

    def _set_on_top(self, enabled: bool) -> None:
        # Changing a window flag hides the window, so show it again
        self.setWindowFlag(Qt.WindowType.WindowStaysOnTopHint, enabled)
        self.show()

    def mouseDoubleClickEvent(self, _event: Any) -> None:
        self.toggle_full_screen()

    def changeEvent(self, event: Any) -> None:
        super().changeEvent(event)
        if event.type() == QEvent.Type.WindowStateChange:
            self.bar.setVisible(not self.isFullScreen())
            self.canvas.view_changed.emit()

    def closeEvent(self, event: Any) -> None:
        self.closing.emit()
        event.accept()


class CameraPanel(QWidget):
    """One camera slot: a title row and a view that can move into its own window."""

    window_opened = pyqtSignal(object)  # CameraWindow
    window_closed = pyqtSignal()
    expand_clicked = pyqtSignal()

    def __init__(self, title: str, placeholder: str, name_edit: QLineEdit) -> None:
        super().__init__()
        self.title = title
        self._name_edit = name_edit
        self.window_view: Optional[CameraWindow] = None
        self.window_geometry: Any = None  # Where the user last left this camera's window

        lay = QVBoxLayout(self)
        lay.setContentsMargins(0, 0, 0, 0)
        lay.setSpacing(8)

        head = QHBoxLayout()
        head.setSpacing(8)
        title_lbl = QLabel(title)
        title_lbl.setObjectName("cardTitle")
        self.name_lbl = QLabel(name_edit.text())
        self.name_lbl.setObjectName("mutedMeta")
        # A long name is clipped instead of keeping the panel from getting narrower
        self.name_lbl.setSizePolicy(QSizePolicy.Policy.Ignored, QSizePolicy.Policy.Preferred)
        self.btn_expand = QPushButton()
        self.btn_expand.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_expand.setStyleSheet("padding: 8px 10px;")
        self.btn_expand.clicked.connect(self.expand_clicked)
        self.set_expanded(False)
        self.btn_pop = QPushButton(" Pop out")
        self.btn_pop.setIcon(make_line_icon("popout", COLOR_TEXT_PRIMARY, 16))
        self.btn_pop.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_pop.setToolTip(f"Open {title} in its own resizable window")
        self.btn_pop.clicked.connect(self.toggle)
        head.addWidget(title_lbl)
        head.addWidget(self.name_lbl, stretch=1)
        head.addWidget(self.btn_expand)
        head.addWidget(self.btn_pop)
        lay.addLayout(head)

        self.canvas = VideoCanvas(placeholder)
        self.away = QLabel(f"{title} is open in its own window\nClose that window to bring the view back here")
        self.away.setObjectName("videoFrame")
        self.away.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.away.setWordWrap(True)
        self.away.setMargin(12)
        self.stack = QStackedWidget()
        self.stack.addWidget(self.canvas)
        self.stack.addWidget(self.away)
        lay.addWidget(self.stack, stretch=1)

        name_edit.textChanged.connect(self._on_name_changed)

    def set_expanded(self, expanded: bool) -> None:
        action = "Show all panels" if expanded else f"Expand {self.title}"
        self.btn_expand.setIcon(make_line_icon("shrink" if expanded else "expand", COLOR_TEXT_PRIMARY, 16))
        self.btn_expand.setToolTip(f"{action} (or double-click the video)")
        self.btn_expand.setAccessibleName(action)

    def mouseDoubleClickEvent(self, _event: Any) -> None:
        if self.window_view is None:
            self.expand_clicked.emit()

    def _window_title(self) -> str:
        name = self._name_edit.text().strip()
        return f"{self.title} — {name}" if name else self.title

    def _on_name_changed(self, name: str) -> None:
        self.name_lbl.setText(name)
        if self.window_view is not None:
            self.window_view.set_title(self._window_title())

    def toggle(self) -> None:
        if self.window_view is not None:
            self.window_view.close()
        else:
            self.pop_out()

    def pop_out(self) -> None:
        self.stack.removeWidget(self.canvas)
        win = CameraWindow(self._window_title(), self.canvas)
        self.canvas.show()
        self.window_view = win
        win.closing.connect(self.dock)
        if self.window_geometry is None or not win.restoreGeometry(self.window_geometry):
            area = self.screen().availableGeometry()
            width = min(1280, int(area.width() * 0.8))
            win.resize(width, min(int(width * 9 / 16) + 52, int(area.height() * 0.85)))
        self.btn_pop.setText(" Bring back")
        self.btn_pop.setIcon(make_line_icon("dock", COLOR_TEXT_PRIMARY, 16))
        self.btn_expand.setEnabled(False)
        self.window_opened.emit(win)
        win.show()

    def dock(self) -> None:
        win, self.window_view = self.window_view, None
        if win is None:
            return
        self.window_geometry = win.saveGeometry()
        self.stack.insertWidget(0, self.canvas)
        self.stack.setCurrentIndex(0)
        self.btn_pop.setText(" Pop out")
        self.btn_pop.setIcon(make_line_icon("popout", COLOR_TEXT_PRIMARY, 16))
        self.btn_expand.setEnabled(True)
        win.deleteLater()
        self.window_closed.emit()


class FrameOutbox:
    """
    Hands rendered frames from a worker thread to the GUI, one per view at most.
    A busy GUI therefore skips frames instead of building up a delay, and nothing is
    rendered for a hidden view or larger than the view shows. Single dict operations
    are atomic in Python, so no lock is needed.
    """

    def __init__(self) -> None:
        self._views: dict[int, tuple[int, int]] = {}
        self._images: dict[int, QImage] = {}

    def set_view(self, slot: int, size: tuple[int, int]) -> None:
        self._views[slot] = size

    def wanted_size(self, slot: int) -> Optional[tuple[int, int]]:
        """Pixel size to render at, or None when this frame should be skipped."""
        size = self._views.get(slot, (0, 0))
        return size if size[0] > 0 and slot not in self._images else None

    def put(self, slot: int, image: QImage) -> None:
        self._images[slot] = image

    def take(self, slot: int) -> Optional[QImage]:
        return self._images.pop(slot, None)


# ---------------------------------------------------------------------------
# Background QThreads: Engine Loader, Live Anti-Spoof Registration, Dual CCTV
# ---------------------------------------------------------------------------
class EngineLoaderThread(QThread):
    loaded = pyqtSignal(object)
    failed = pyqtSignal(str)

    def __init__(
        self,
        model_name: str,
        use_gpu: bool,
        vram_mb: int,
        det_size: int,
        det_thresh: float,
        cpu_threads: int,
        verify_models: bool,
    ) -> None:
        super().__init__()
        self.model_name = model_name
        self.use_gpu = use_gpu
        self.vram_mb = vram_mb
        self.det_size = det_size
        self.det_thresh = det_thresh
        self.cpu_threads = cpu_threads
        self.verify_models = verify_models

    def run(self) -> None:
        try:
            manifest = core.DEFAULT_MANIFEST_FILE if self.verify_models else None
            engine = core.LocalFaceEngine(
                model_name=self.model_name,
                use_gpu=self.use_gpu,
                vram_limit_mb=self.vram_mb,
                det_size=self.det_size,
                det_thresh=self.det_thresh,
                cpu_threads=self.cpu_threads,
                verify_manifest=manifest,
            )
            self.loaded.emit(engine)
        except Exception as exc:
            self.failed.emit(str(exc))


class RegistrationWorker(QThread):
    frame_ready = pyqtSignal(int)
    liveness_update = pyqtSignal(object, str, bool, int, int)  # LivenessState, reason, accepted, score, bg_count
    sample_captured = pyqtSignal(int, int, str)
    enrollment_done = pyqtSignal(str, int)
    error_occurred = pyqtSignal(str)

    def __init__(
        self,
        engine: core.LocalFaceEngine,
        engine_lock: threading.Lock,
        vault: core.EncryptedFaceVault,
        vault_lock: threading.Lock,
        camera_index: int,
        use_4k: bool,
        first_name: str,
        last_name: str,
        student_id: str,
        target_samples: int,
        auto_enabled: bool = True,
        require_liveness: bool = True,
    ) -> None:
        super().__init__()
        self.engine = engine
        self.engine_lock = engine_lock
        self.vault = vault
        self.vault_lock = vault_lock
        self.camera_index = camera_index
        self.use_4k = use_4k
        self.first_name = first_name
        self.last_name = last_name
        self.student_id = student_id
        self.display_label = f"{first_name} {last_name} ({student_id})"
        self.target_samples = target_samples
        self.require_liveness = require_liveness
        self.outbox = FrameOutbox()

        self._running = True
        self._capture_requested = False
        self._auto_capture = auto_enabled

    def request_capture(self) -> None:
        self._capture_requested = True

    def set_auto_capture(self, enabled: bool) -> None:
        self._auto_capture = enabled

    def stop(self) -> None:
        self._running = False

    def run(self) -> None:
        cam: Optional[core.ThreadedCamera] = None
        try:
            w, h = (3840, 2160) if self.use_4k else (1920, 1080)
            cam = core.ThreadedCamera(
                source=self.camera_index,
                width=w,
                height=h,
                use_mjpg=True,
                name="4K-EnrollCam" if self.use_4k else "EnrollCam",
                auto_reconnect=False,
            )
            selector = core.SmartAutoEnrollmentSelector(
                target_samples=self.target_samples,
                require_liveness=self.require_liveness,
            )
            last_fid = -1
            fps_meter = core.FpsMeter()

            while self._running:
                fid, frame = cam.read(last_fid)
                if frame is None:
                    if not cam.connected:
                        raise RuntimeError(
                            f"Webcam {self.camera_index} stopped sending video. "
                            "Check the cable, and close any other app that uses it."
                        )
                    self.msleep(4)
                    continue
                last_fid = fid

                # Enable 106-point landmarks for exact eye-blink EAR & 3D anti-spoof liveness
                with self.engine_lock:
                    faces = self.engine.analyze(frame, include_landmarks=True)

                fps = fps_meter.tick()

                force_now = self._capture_requested
                self._capture_requested = False

                primary, ignored, report, chosen = selector.process_frame(
                    frame,
                    faces,
                    auto_enabled=self._auto_capture,
                    force_now=force_now,
                )

                self.liveness_update.emit(
                    selector.last_liveness_state,
                    report.reason,
                    report.accepted,
                    int(round(report.score)),
                    len(ignored),
                )

                if chosen is not None:
                    best_face, best_report = chosen
                    try:
                        with self.vault_lock:
                            total = self.vault.add_embedding(
                                self.first_name,
                                self.last_name,
                                self.student_id,
                                best_face.embedding,
                            )
                        info = (
                            f"Saved sample {selector.captured_count}/{self.target_samples} "
                            f"for {self.display_label} (quality {best_report.score:.0f}/100, vault total {total})"
                        )
                        self.sample_captured.emit(selector.captured_count, self.target_samples, info)
                        if selector.is_complete:
                            self._auto_capture = False
                            self.enrollment_done.emit(self.display_label, selector.captured_count)
                            break
                    except Exception as exc:
                        self.error_occurred.emit(f"Sample not saved. {exc}")
                        break

                view = self.outbox.wanted_size(0)
                if view is None:
                    continue
                dev = "RTX 3050 CUDA" if self.engine.using_gpu else "Ryzen CPU"
                annotated = core.draw_registration_overlay(
                    frame,
                    primary,
                    ignored,
                    report,
                    captured=selector.captured_count,
                    target=self.target_samples,
                    fps=fps,
                    device_label=dev,
                    liveness_state=selector.last_liveness_state,
                    max_width=view[0],
                    max_height=view[1],
                )
                self.outbox.put(0, bgr_to_qimage(annotated))
                self.frame_ready.emit(0)
        except Exception as exc:
            self.error_occurred.emit(str(exc))
        finally:
            if cam is not None:
                cam.close()


class CCTVMonitorWorker(QThread):
    """
    Runs face recognition in this thread and draws the video in a second one, so the
    picture stays smooth while the GPU is busy with a crowded room.
    """

    frame_ready = pyqtSignal(int)
    camera_status = pyqtSignal(int, str)  # slot, message to show instead of video
    presence_update = pyqtSignal(dict)
    event_logged = pyqtSignal(str, str, str, str, float)
    error_occurred = pyqtSignal(str)

    def __init__(
        self,
        engine: core.LocalFaceEngine,
        engine_lock: threading.Lock,
        vault: core.EncryptedFaceVault,
        vault_lock: threading.Lock,
        cam_specs: list[dict[str, Any]],
        threshold: float,
        margin: float,
        stride: int,
        blur_unknown: bool,
        enable_audit: bool,
        allow_non_lan: bool = False,
    ) -> None:
        super().__init__()
        self.engine = engine
        self.engine_lock = engine_lock
        self.vault = vault
        self.vault_lock = vault_lock
        self.cam_specs = cam_specs
        self.threshold = threshold
        self.margin = margin
        self.stride = max(1, stride)
        self.blur_unknown = blur_unknown
        self.enable_audit = enable_audit
        self.allow_non_lan = allow_non_lan
        self.outbox = FrameOutbox()
        self._running = True

    def set_blur_unknown(self, enabled: bool) -> None:
        self.blur_unknown = enabled

    def set_audit(self, enabled: bool) -> None:
        self.enable_audit = enabled

    def set_thresholds(self, threshold: float, margin: float, stride: int) -> None:
        self.threshold = threshold
        self.margin = margin
        self.stride = max(1, stride)

    def stop(self) -> None:
        self._running = False

    def _open_cameras(self) -> list[dict[str, Any]]:
        """Open every usable camera. A bad source is reported in its own view only."""
        states: list[dict[str, Any]] = []
        errors: list[str] = []
        for spec in self.cam_specs:
            try:
                source = core.validate_cctv_source(spec["source"], allow_non_lan=self.allow_non_lan)
            except (ValueError, OSError) as exc:
                errors.append(f"{spec['name']}: {exc}")
                self.camera_status.emit(spec["slot"], f"{spec['name']} could not start\n{exc}")
                continue
            cam = core.ThreadedCamera(
                source=source,
                width=1920,
                height=1080,
                use_mjpg=True,
                name=spec["name"],
                auto_reconnect=True,
                open_async=True,
            )
            states.append(
                {
                    "cam": cam,
                    "slot": spec["slot"],
                    "name": spec["name"],
                    "smoother": core.TemporalIdentityFilter(window=4, min_votes=2),
                    "last_frame_id": -1,
                    # Newest analyzed (frame id, frame, faces, time). Replaced as a whole, so the
                    # preview thread can read it without a lock.
                    "result": None,
                }
            )
            self.camera_status.emit(spec["slot"], f"Connecting to {spec['name']}")
        if not states:
            raise RuntimeError("\n".join(errors) or "No camera to monitor.")
        return states

    def _preview_loop(self, states: list[dict[str, Any]]) -> None:
        """Draw the newest frame of each camera with the newest known face boxes."""
        views = [{"st": st, "cam": st["cam"], "last_id": -1, "online": False} for st in states]
        while self._running:
            did_work = False
            for v in views:
                st, cam, slot = v["st"], v["cam"], v["st"]["slot"]
                if not cam.connected:
                    if v["online"]:
                        v["online"] = False
                        self.camera_status.emit(slot, f"{st['name']} is offline\nReconnecting")
                    continue

                blur = self.blur_unknown
                result = st["result"]
                if blur:
                    # Show only analyzed frames, so a new face is never shown unblurred
                    if result is None or result[0] == v["last_id"]:
                        continue
                    fid, frame, faces, _ = result
                else:
                    fid, frame = cam.read(v["last_id"])
                    if frame is None:
                        continue
                    faces = []
                    if result is not None:
                        age = time.monotonic() - result[3]
                        faces = core.advance_faces(result[2], min(age, 0.3))
                did_work = True
                v["online"] = True
                v["last_id"] = fid

                size = self.outbox.wanted_size(slot)
                if size is not None:
                    preview = core.render_preview(frame, faces, size[0], size[1], blur_unknown=blur)
                    self.outbox.put(slot, bgr_to_qimage(preview))
                    self.frame_ready.emit(slot)
            if not did_work:
                time.sleep(0.004)

    def _run_preview(self, states: list[dict[str, Any]]) -> None:
        try:
            self._preview_loop(states)
        except Exception as exc:
            self._running = False
            self.error_occurred.emit(f"Video preview stopped: {exc}")

    def run(self) -> None:
        states: list[dict[str, Any]] = []
        audit: Optional[core.LocalAuditLogger] = None
        last_ui_event: dict[str, float] = {}
        room_presence: dict[str, tuple[str, float, float]] = {}
        last_presence_emit = 0.0
        preview_thread: Optional[threading.Thread] = None

        try:
            states = self._open_cameras()
            preview_thread = threading.Thread(
                target=self._run_preview, args=(states,), name="cctv-preview", daemon=True
            )
            preview_thread.start()

            while self._running:
                did_work = False

                for st in states:
                    if not self._running:
                        break
                    cam: core.ThreadedCamera = st["cam"]
                    if not cam.connected:
                        if st["result"] is not None:
                            # Forget old boxes and votes so they cannot reappear on reconnect
                            st["result"] = None
                            st["smoother"] = core.TemporalIdentityFilter(window=4, min_votes=2)
                        continue

                    fid, frame = cam.read(st["last_frame_id"])
                    # Stride N analyzes every Nth camera frame. Blur shows analyzed frames only,
                    # so it analyzes as many as the GPU can handle.
                    stride = 1 if self.blur_unknown else self.stride
                    if frame is None or fid < st["last_frame_id"] + stride:
                        continue
                    did_work = True
                    frame_ts = time.monotonic()
                    st["last_frame_id"] = fid

                    # include_landmarks=False keeps dual-CCTV GPU inference at max speed
                    with self.engine_lock:
                        faces = self.engine.analyze(frame, include_landmarks=False)
                    with self.vault_lock:
                        self.engine.identify(faces, self.vault, self.threshold, self.margin)
                    faces = st["smoother"].update(faces, frame_ts)
                    st["result"] = (fid, frame, faces, frame_ts)
                    now_mono = time.monotonic()

                    for f in faces:
                        if f.name == "Verifying...":
                            continue
                        if f.name != "Unknown":
                            room_presence[f.name] = (st["name"], f.similarity, now_mono)
                        if self.enable_audit:
                            audit = audit or core.LocalAuditLogger()
                            audit.log_event(
                                "cctv_recognition",
                                f.name,
                                f.similarity,
                                extra={
                                    "camera": st["name"],
                                    "student_id": f.student_id,
                                    "first_name": f.first_name,
                                    "last_name": f.last_name,
                                },
                            )
                        ev_key = f"{st['slot']}:{f.student_id or f.name}"
                        if (now_mono - last_ui_event.get(ev_key, float("-inf"))) >= 3.0:
                            last_ui_event[ev_key] = now_mono
                            full_name = f"{f.first_name} {f.last_name}".strip() or "Unknown"
                            self.event_logged.emit(
                                time.strftime("%H:%M:%S"),
                                st["name"],
                                f.student_id or "—",
                                full_name,
                                float(f.similarity),
                            )

                now_mono = time.monotonic()
                if (now_mono - last_presence_emit) >= 0.4:
                    last_presence_emit = now_mono
                    room_presence = {k: v for k, v in room_presence.items() if (now_mono - v[2]) <= 5.0}
                    self.presence_update.emit({k: (v[0], v[1]) for k, v in room_presence.items()})

                if not did_work:
                    self.msleep(4)
        except Exception as exc:
            self.error_occurred.emit(str(exc))
        finally:
            self._running = False
            if preview_thread is not None:
                preview_thread.join(timeout=2.0)
            for st in states:
                st["cam"].request_close()
            for st in states:
                st["cam"].close()


# ---------------------------------------------------------------------------
# Main Desktop Console Window
# ---------------------------------------------------------------------------
class SecureFaceApp(QMainWindow):
    def __init__(self) -> None:
        super().__init__()
        self.setWindowTitle("Face ID — Local CCTV & Live Registration Console")
        self.resize(1420, 880)

        self.engine: Optional[core.LocalFaceEngine] = None
        self.engine_lock = threading.Lock()
        self.vault_lock = threading.Lock()
        self.vault: Optional[core.EncryptedFaceVault] = None

        self.loader_thread: Optional[EngineLoaderThread] = None
        self.reg_worker: Optional[RegistrationWorker] = None
        self.cctv_worker: Optional[CCTVMonitorWorker] = None
        self._retired: list[QThread] = []  # Told to stop, but still closing their camera

        self._init_vault()
        self._build_ui()
        self._restore_layout()
        self._load_saved_camera_defaults()
        self._refresh_vault_table()
        self._reload_engine()

    def _init_vault(self) -> None:
        passphrase: Optional[str] = None
        note = ""
        while self.vault is None:
            try:
                self.vault = core.EncryptedFaceVault(passphrase=passphrase, prompt=False)
            except Exception as exc:
                wrong_passphrase = passphrase is not None and isinstance(exc, PermissionError)
                if not wrong_passphrase and not isinstance(exc, core.VaultPassphraseRequired):
                    QMessageBox.critical(self, "Vault could not be opened", str(exc))
                    sys.exit(1)
                note = "That passphrase did not work.\n" if wrong_passphrase else ""
                passphrase, ok = QInputDialog.getText(
                    self,
                    "Unlock encrypted vault",
                    f"{note}Enter vault passphrase",
                    QLineEdit.EchoMode.Password,
                )
                if not ok or not passphrase:
                    QMessageBox.critical(self, "Vault locked", "Cannot start without unlocking the biometric vault.")
                    sys.exit(1)

    # -----------------------------------------------------------------------
    # Layout Shell: 240px Graphite Sidebar + Fluid Stacked Workspace
    # -----------------------------------------------------------------------
    def _build_ui(self) -> None:
        root = QWidget()
        shell = QHBoxLayout(root)
        shell.setContentsMargins(0, 0, 0, 0)
        shell.setSpacing(0)

        shell.addWidget(self._build_sidebar())

        self.pages = QStackedWidget()
        self.pages.addWidget(self._build_monitor_page())
        self.pages.addWidget(self._build_registration_page())
        self.pages.addWidget(self._build_vault_page())
        self.pages.addWidget(self._build_settings_page())
        shell.addWidget(self.pages, stretch=1)

        self.setCentralWidget(root)
        self.status_bar = QStatusBar()
        self.setStatusBar(self.status_bar)
        self.status_bar.showMessage("Loading local ONNX models")

        # Keyboard shortcuts
        # Off unless the camera runs, so Space still presses the focused button elsewhere
        self.space_shortcut = QShortcut(QKeySequence("Space"), self, activated=self._on_space_shortcut)
        self.space_shortcut.setEnabled(False)
        QShortcut(QKeySequence("B"), self, activated=self._toggle_blur_shortcut)
        QShortcut(QKeySequence("Ctrl+B"), self, activated=self._toggle_sidebar)

    def _build_sidebar(self) -> QFrame:
        sidebar = QFrame()
        sidebar.setObjectName("sidebar")
        self.sidebar = sidebar
        layout = QVBoxLayout(sidebar)
        self.sidebar_layout = layout
        layout.setContentsMargins(16, 20, 16, 16)
        layout.setSpacing(4)

        # Flat product mark + wordmark
        brand_row = QHBoxLayout()
        brand_row.setContentsMargins(8, 0, 8, 12)
        brand_row.setSpacing(10)
        mark = QLabel()
        mark.setPixmap(make_line_icon("brand", COLOR_TEXT_PRIMARY, 18).pixmap(18, 18))
        wordmark = QLabel("Face ID")
        wordmark.setObjectName("wordmark")
        self.btn_sidebar = QPushButton()
        self.btn_sidebar.setObjectName("navBtn")
        self.btn_sidebar.setFixedWidth(40)
        self.btn_sidebar.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_sidebar.setIcon(make_line_icon("sidebar", COLOR_TEXT_SECONDARY, 16))
        self.btn_sidebar.clicked.connect(self._toggle_sidebar)
        brand_row.addWidget(mark)
        brand_row.addWidget(wordmark)
        brand_row.addStretch(1)
        brand_row.addWidget(self.btn_sidebar)
        self.brand_row = brand_row
        layout.addLayout(brand_row)

        # Navigation group
        nav_label = QLabel("Console")
        nav_label.setObjectName("sectionLabel")
        layout.addSpacing(8)
        layout.addWidget(nav_label)
        layout.addSpacing(4)

        self.nav_group = QButtonGroup(self)
        self.nav_group.setExclusive(True)
        nav_items = [
            ("Room monitor", "monitor", 0),
            ("Live registration", "scan", 1),
            ("Encrypted vault", "vault", 2),
            ("Settings", "settings", 3),
        ]
        self.nav_buttons: list[QPushButton] = []
        for label, icon_name, idx in nav_items:
            btn = QPushButton()
            btn.setAccessibleName(label)
            btn.setObjectName("navBtn")
            btn.setCheckable(True)
            btn.setCursor(Qt.CursorShape.PointingHandCursor)
            btn.setIcon(make_line_icon(icon_name, COLOR_TEXT_SECONDARY, 16))
            btn.setIconSize(QSize(16, 16))
            btn.clicked.connect(lambda _checked, i=idx: self._switch_page(i))
            self.nav_group.addButton(btn, idx)
            self.nav_buttons.append(btn)
            layout.addWidget(btn)
        self.nav_buttons[0].setChecked(True)
        self.nav_labels = [label for label, _icon, _idx in nav_items]

        layout.addStretch(1)

        # Quiet bottom hardware & security telemetry readout
        div = QFrame()
        div.setObjectName("divider")
        layout.addWidget(div)
        layout.addSpacing(12)

        hw_row = QHBoxLayout()
        hw_row.setContentsMargins(4, 0, 4, 0)
        hw_row.setSpacing(8)
        self.hw_dot = StatusDot(COLOR_CAUTION, diameter=6)
        self.hw_status_lbl = QLabel("Loading engine")
        self.hw_status_lbl.setStyleSheet(f"color: {COLOR_TEXT_PRIMARY}; font-size: 12px; font-weight: 500;")
        hw_row.addWidget(self.hw_dot)
        hw_row.addWidget(self.hw_status_lbl, stretch=1)
        layout.addLayout(hw_row)
        self.hw_row = hw_row

        self.hw_detail_lbl = QLabel("buffalo_l  640px")
        self.hw_detail_lbl.setObjectName("monoMeta")
        self.hw_detail_lbl.setContentsMargins(18, 2, 0, 8)
        layout.addWidget(self.hw_detail_lbl)

        self.vault_count_lbl = QLabel("0 students enrolled")
        self.vault_count_lbl.setObjectName("monoMeta")
        self.vault_count_lbl.setContentsMargins(4, 0, 0, 2)
        layout.addWidget(self.vault_count_lbl)

        sec_note = QLabel("Offline  AES-256-GCM  LAN-only")
        sec_note.setObjectName("mutedMeta")
        sec_note.setContentsMargins(4, 0, 0, 0)
        layout.addWidget(sec_note)

        # Text that does not fit in the collapsed icon strip
        self.sidebar_text = [
            mark, wordmark, nav_label, self.hw_status_lbl, self.hw_detail_lbl, self.vault_count_lbl, sec_note
        ]
        self._set_sidebar_collapsed(False)
        return sidebar

    def _set_sidebar_collapsed(self, collapsed: bool) -> None:
        """Switch between the full side panel and a slim strip with icons only."""
        self.sidebar_collapsed = collapsed
        self.sidebar.setFixedWidth(64 if collapsed else 240)
        side = 12 if collapsed else 16
        self.sidebar_layout.setContentsMargins(side, 20, side, 16)
        self.brand_row.setContentsMargins(0 if collapsed else 8, 0, 0, 12)
        edge = 0 if collapsed else 4  # Without margins, the lone status dot is centered
        self.hw_row.setContentsMargins(edge, 0, edge, 0)
        for widget in self.sidebar_text:
            widget.setVisible(not collapsed)
        for btn, label in zip(self.nav_buttons, self.nav_labels):
            btn.setText("" if collapsed else f"  {label}")
            btn.setToolTip(label if collapsed else "")
        action = "Show side panel" if collapsed else "Hide side panel"
        self.btn_sidebar.setToolTip(f"{action} (Ctrl+B)")
        self.btn_sidebar.setAccessibleName(action)

    def _toggle_sidebar(self) -> None:
        self._set_sidebar_collapsed(not self.sidebar_collapsed)
        self._layout_timer.start()

    def _set_engine_status(self, color_hex: str, text: str) -> None:
        self.hw_dot.set_color(color_hex)
        self.hw_dot.setToolTip(text)  # The only status shown while the side panel is collapsed
        self.hw_status_lbl.setText(text)

    def _switch_page(self, index: int) -> None:
        self.pages.setCurrentIndex(index)
        for i, btn in enumerate(self.nav_buttons):
            btn.setChecked(i == index)
            icon_key = ["monitor", "scan", "vault", "settings"][i]
            col = COLOR_TEXT_PRIMARY if i == index else COLOR_TEXT_SECONDARY
            btn.setIcon(make_line_icon(icon_key, col, 16))

    # -----------------------------------------------------------------------
    # Page 0: Room Monitor (Dual CCTV + In-Room Roster + Event Log)
    # -----------------------------------------------------------------------
    def _build_monitor_page(self) -> QWidget:
        page = QWidget()
        outer = QVBoxLayout(page)
        outer.setContentsMargins(0, 0, 0, 0)
        outer.setSpacing(0)

        # 56px Page Header
        header = QFrame()
        header.setObjectName("pageHeader")
        header.setFixedHeight(60)
        h_lay = QHBoxLayout(header)
        h_lay.setContentsMargins(24, 0, 24, 0)
        h_lay.setSpacing(12)

        title_lbl = QLabel("Room monitor")
        title_lbl.setObjectName("pageTitle")
        h_lay.addWidget(title_lbl)
        h_lay.addStretch(1)

        self.chk_blur = QCheckBox("Blur unknown")
        self.chk_blur.setCursor(Qt.CursorShape.PointingHandCursor)
        self.chk_blur.toggled.connect(self._on_blur_toggled)
        blur_cap = QLabel("B")
        blur_cap.setObjectName("keycap")
        blur_cap.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)

        self.chk_audit = QCheckBox("Write audit log")
        self.chk_audit.setChecked(True)
        self.chk_audit.setCursor(Qt.CursorShape.PointingHandCursor)
        self.chk_audit.toggled.connect(self._on_audit_toggled)

        self.btn_stop_cctv = QPushButton("Stop")
        self.btn_stop_cctv.setObjectName("dangerBtn")
        self.btn_stop_cctv.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_stop_cctv.setEnabled(False)
        self.btn_stop_cctv.clicked.connect(self._stop_cctv)

        self.btn_start_cctv = QPushButton("Start monitor")
        self.btn_start_cctv.setObjectName("primaryBtn")
        self.btn_start_cctv.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_start_cctv.setEnabled(False)
        self.btn_start_cctv.clicked.connect(self._start_cctv)

        h_lay.addWidget(self.chk_blur)
        h_lay.addWidget(blur_cap)
        h_lay.addSpacing(8)
        h_lay.addWidget(self.chk_audit)
        h_lay.addSpacing(12)
        h_lay.addWidget(self.btn_stop_cctv)
        h_lay.addWidget(self.btn_start_cctv)
        outer.addWidget(header)

        # Workspace body
        body = QVBoxLayout()
        body.setContentsMargins(24, 20, 24, 20)
        body.setSpacing(16)

        # Compact Camera Sources Card
        src_card = QFrame()
        src_card.setObjectName("card")
        src_lay = QHBoxLayout(src_card)
        src_lay.setContentsMargins(16, 12, 16, 12)
        src_lay.setSpacing(12)

        self.cam1_name = QLineEdit("Room-Door-CCTV")
        self.cam1_name.setFixedWidth(148)
        self.cam1_src = QLineEdit("0")
        self.cam1_src.setPlaceholderText("rtsp://user:pass@192.168.1.50:554/stream1 or 0")

        self.cam2_name = QLineEdit("Room-Corner-CCTV")
        self.cam2_name.setFixedWidth(148)
        self.cam2_src = QLineEdit("")
        self.cam2_src.setPlaceholderText("Second LAN RTSP URL (optional)")

        btn_load = QPushButton("Load")
        btn_load.setCursor(Qt.CursorShape.PointingHandCursor)
        btn_load.clicked.connect(self._load_cameras_dialog)
        btn_save = QPushButton("Save")
        btn_save.setCursor(Qt.CursorShape.PointingHandCursor)
        btn_save.clicked.connect(self._save_cameras_config)

        c1_lbl = QLabel("Cam 1")
        c1_lbl.setObjectName("mutedMeta")
        c2_lbl = QLabel("Cam 2")
        c2_lbl.setObjectName("mutedMeta")

        src_lay.addWidget(c1_lbl)
        src_lay.addWidget(self.cam1_name)
        src_lay.addWidget(self.cam1_src, stretch=1)
        src_lay.addSpacing(4)
        src_lay.addWidget(c2_lbl)
        src_lay.addWidget(self.cam2_name)
        src_lay.addWidget(self.cam2_src, stretch=1)
        src_lay.addWidget(btn_load)
        src_lay.addWidget(btn_save)
        body.addWidget(src_card)

        # Primary Moment: Dual Recessed CCTV Viewports
        self.feeds_split = GripSplitter(Qt.Orientation.Horizontal, (2, 1))
        self.cam_panels = [
            CameraPanel("Camera 1", "Camera 1 idle\nSet Cam 1 to 0 to test with your 4K webcam", self.cam1_name),
            CameraPanel(
                "Camera 2", "Camera 2 idle\nEnter a second LAN RTSP URL for dual monitoring", self.cam2_name
            ),
        ]
        for panel in self.cam_panels:
            panel.canvas.view_changed.connect(self._push_view_sizes)
            panel.window_opened.connect(self._on_camera_window_opened)
            panel.window_closed.connect(self._on_camera_window_closed)
            panel.expand_clicked.connect(lambda p=panel: self._set_expanded(None if self._expanded is p else p))
            self.feeds_split.addWidget(panel)
        self._expanded: Optional[CameraPanel] = None

        # Asymmetric Bottom Row: In-Room Roster + Recent Recognitions Table
        self.bottom_split = GripSplitter(Qt.Orientation.Horizontal, (1, 3))

        roster_card = QFrame()
        roster_card.setObjectName("card")
        roster_card.setMinimumWidth(220)
        roster_lay = QVBoxLayout(roster_card)
        roster_lay.setContentsMargins(16, 14, 16, 14)
        roster_lay.setSpacing(8)

        r_head = QHBoxLayout()
        r_title = QLabel("In room now")
        r_title.setObjectName("cardTitle")
        self.presence_count_lbl = QLabel("0")
        self.presence_count_lbl.setObjectName("monoMeta")
        r_head.addWidget(r_title)
        r_head.addStretch(1)
        r_head.addWidget(self.presence_count_lbl)
        roster_lay.addLayout(r_head)

        self.presence_list = QListWidget()
        self.presence_list.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.presence_list.setTextElideMode(Qt.TextElideMode.ElideRight)
        self._set_empty_presence()
        roster_lay.addWidget(self.presence_list)
        self.bottom_split.addWidget(roster_card)

        events_card = QFrame()
        events_card.setObjectName("card")
        ev_lay = QVBoxLayout(events_card)
        ev_lay.setContentsMargins(16, 14, 16, 14)
        ev_lay.setSpacing(8)

        ev_head = QHBoxLayout()
        ev_title = QLabel("Recent recognitions")
        ev_title.setObjectName("cardTitle")
        ev_meta = QLabel("Metadata only — zero images stored")
        ev_meta.setObjectName("mutedMeta")
        ev_head.addWidget(ev_title)
        ev_head.addStretch(1)
        ev_head.addWidget(ev_meta)
        ev_lay.addLayout(ev_head)

        self.events_table = QTableWidget(0, 5)
        self.events_table.setHorizontalHeaderLabels(["Time", "Camera", "Student ID", "Name", "Match"])
        self.events_table.horizontalHeader().setSectionResizeMode(QHeaderView.ResizeMode.Stretch)
        self.events_table.verticalHeader().setVisible(False)
        self.events_table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.events_table.setSelectionMode(QTableWidget.SelectionMode.SingleSelection)
        self.events_table.horizontalHeader().setDefaultAlignment(
            Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignVCenter
        )
        ev_lay.addWidget(self.events_table)
        events_card.setMinimumWidth(360)
        self.bottom_split.addWidget(events_card)
        self.bottom_split.setMinimumHeight(130)

        self.rows_split = GripSplitter(Qt.Orientation.Vertical, (3, 1))
        self.rows_split.addWidget(self.feeds_split)
        self.rows_split.addWidget(self.bottom_split)
        body.addWidget(self.rows_split, stretch=1)

        # When the window grows, the video gets the extra space first
        self.splitters = {"feeds": self.feeds_split, "bottom": self.bottom_split, "rows": self.rows_split}
        self._layout_timer = QTimer(self, singleShot=True, interval=500)
        self._layout_timer.timeout.connect(self._save_layout)
        for split in self.splitters.values():
            split.setStretchFactor(0, 2 if split is self.feeds_split else 1 if split is self.rows_split else 0)
            split.setStretchFactor(1, 0 if split is self.rows_split else 1)
            split.splitterMoved.connect(lambda _pos, _index: self._layout_timer.start())
        outer.addLayout(body, stretch=1)
        return page

    def _set_expanded(self, panel: Optional[CameraPanel]) -> None:
        """Give one camera the whole workspace, or show every panel again with None."""
        self._expanded = panel
        for other in self.cam_panels:
            other.setVisible(panel is None or other is panel)
            other.set_expanded(other is panel)
        self.bottom_split.setVisible(panel is None)

    def _on_camera_window_closed(self) -> None:
        # The returning view may belong to a panel that is hidden behind an expanded one
        self._set_expanded(None)

    def _save_layout(self) -> None:
        if self._expanded is not None:
            return  # Hidden panels report no size
        store = QSettings(str(LAYOUT_FILE), QSettings.Format.IniFormat)
        store.setValue("window", self.saveGeometry())
        store.setValue("sidebar_collapsed", int(self.sidebar_collapsed))
        for name, split in self.splitters.items():
            store.setValue(f"split_{name}", split.saveState())
        for slot, panel in enumerate(self.cam_panels):
            if panel.window_geometry is not None:
                store.setValue(f"camera_window_{slot + 1}", panel.window_geometry)

    def _restore_layout(self) -> None:
        if not LAYOUT_FILE.is_file():
            return
        store = QSettings(str(LAYOUT_FILE), QSettings.Format.IniFormat)
        self._set_sidebar_collapsed(str(store.value("sidebar_collapsed")) == "1")
        # A damaged or older file must not stop the console, so bad values are skipped
        for key, restore in (
            ("window", self.restoreGeometry),
            *((f"split_{name}", split.restoreState) for name, split in self.splitters.items()),
        ):
            value = store.value(key)
            if isinstance(value, QByteArray):
                restore(value)
        for slot, panel in enumerate(self.cam_panels):
            value = store.value(f"camera_window_{slot + 1}")
            if isinstance(value, QByteArray):
                panel.window_geometry = value

    # -----------------------------------------------------------------------
    # Page 1: 4K Live Registration (Anti-Spoof + Randomized Liveness)
    # -----------------------------------------------------------------------
    def _build_registration_page(self) -> QWidget:
        page = QWidget()
        outer = QVBoxLayout(page)
        outer.setContentsMargins(0, 0, 0, 0)
        outer.setSpacing(0)

        # 56px Page Header
        header = QFrame()
        header.setObjectName("pageHeader")
        header.setFixedHeight(60)
        h_lay = QHBoxLayout(header)
        h_lay.setContentsMargins(24, 0, 24, 0)
        h_lay.setSpacing(12)

        title_lbl = QLabel("Live registration")
        title_lbl.setObjectName("pageTitle")
        sub_lbl = QLabel("Real person verification required — photos and videos are blocked")
        sub_lbl.setObjectName("pageSub")
        h_lay.addWidget(title_lbl)
        h_lay.addSpacing(8)
        h_lay.addWidget(sub_lbl)
        h_lay.addStretch(1)

        self.btn_stop_reg = QPushButton("Stop camera")
        self.btn_stop_reg.setObjectName("dangerBtn")
        self.btn_stop_reg.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_stop_reg.setEnabled(False)
        self.btn_stop_reg.clicked.connect(self._stop_registration)

        self.btn_start_reg = QPushButton("Start registration")
        self.btn_start_reg.setObjectName("primaryBtn")
        self.btn_start_reg.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_start_reg.setEnabled(False)
        self.btn_start_reg.clicked.connect(self._start_registration)

        h_lay.addWidget(self.btn_stop_reg)
        h_lay.addWidget(self.btn_start_reg)
        outer.addWidget(header)

        # Asymmetric Split: 4K Optical Viewfinder (left) + Control Rail (348px right)
        body = QHBoxLayout()
        body.setContentsMargins(24, 20, 24, 20)
        body.setSpacing(20)

        left_col = QVBoxLayout()
        left_col.setSpacing(12)

        self.pose_banner = QLabel("Enter student details on the right and start the camera for live liveness verification")
        self.pose_banner.setObjectName("guidanceBar")
        left_col.addWidget(self.pose_banner)

        self.reg_canvas = VideoCanvas("4K registration camera idle\nCenter face inside the optical reticle when started")
        self.reg_canvas.view_changed.connect(self._push_view_sizes)
        left_col.addWidget(self.reg_canvas, stretch=1)

        # Telemetry bar under viewfinder
        tele_row = QHBoxLayout()
        tele_row.setSpacing(12)
        self.quality_lbl = QLabel("Waiting for live feed")
        self.quality_lbl.setObjectName("mutedMeta")
        self.quality_num = QLabel("0/100")
        self.quality_num.setObjectName("monoMeta")
        self.quality_bar = QProgressBar()
        self.quality_bar.setRange(0, 100)
        self.quality_bar.setValue(0)
        self.quality_bar.setFixedWidth(160)
        tele_row.addWidget(self.quality_lbl, stretch=1)
        tele_row.addWidget(self.quality_num)
        tele_row.addWidget(self.quality_bar)
        left_col.addLayout(tele_row)
        body.addLayout(left_col, stretch=1)

        # Right Control Rail (348px)
        rail = QFrame()
        rail.setObjectName("card")
        rail.setFixedWidth(348)
        r_lay = QVBoxLayout(rail)
        r_lay.setContentsMargins(20, 20, 20, 20)
        r_lay.setSpacing(16)

        # Section 1: Student identity
        s1_title = QLabel("Student details")
        s1_title.setObjectName("cardTitle")
        r_lay.addWidget(s1_title)

        form = QFormLayout()
        form.setSpacing(10)
        self.reg_first_edit = QLineEdit()
        self.reg_first_edit.setPlaceholderText("Maria")
        self.reg_last_edit = QLineEdit()
        self.reg_last_edit.setPlaceholderText("Santos")
        self.reg_sid_edit = QLineEdit()
        self.reg_sid_edit.setPlaceholderText("1234567")
        self.reg_cam_spin = QSpinBox()
        self.reg_cam_spin.setRange(0, 10)
        self.reg_cam_spin.setValue(0)
        self.reg_samples_spin = QSpinBox()
        self.reg_samples_spin.setRange(1, 15)
        self.reg_samples_spin.setValue(5)

        form.addRow("First name", self.reg_first_edit)
        form.addRow("Last name", self.reg_last_edit)
        form.addRow("Student ID", self.reg_sid_edit)
        form.addRow("Webcam", self.reg_cam_spin)
        form.addRow("Samples", self.reg_samples_spin)
        r_lay.addLayout(form)

        self.chk_4k = QCheckBox("4K MJPG capture (3840x2160)")
        self.chk_4k.setChecked(True)
        self.chk_4k.setCursor(Qt.CursorShape.PointingHandCursor)
        r_lay.addWidget(self.chk_4k)

        div1 = QFrame()
        div1.setObjectName("divider")
        r_lay.addWidget(div1)

        # Section 2: 3-Step Anti-Spoof Liveness Checklist
        s2_title = QLabel("Anti-spoof liveness")
        s2_title.setObjectName("cardTitle")
        r_lay.addWidget(s2_title)

        steps_box = QVBoxLayout()
        steps_box.setSpacing(4)
        self.step_passive = LivenessStepRow("Real skin & anti-screen", "Blocks photos, prints, and phone glare")
        self.step_turn = LivenessStepRow("Randomized head turn", "Defeats pre-recorded video replay")
        self.step_blink = LivenessStepRow("Live eye blink", "106-point eyelid closure check")
        steps_box.addWidget(self.step_passive)
        steps_box.addWidget(self.step_turn)
        steps_box.addWidget(self.step_blink)
        r_lay.addLayout(steps_box)

        div2 = QFrame()
        div2.setObjectName("divider")
        r_lay.addWidget(div2)

        # Section 3: Auto-Capture & Progress
        self.chk_auto_cap = QCheckBox("Auto-select sharpest live frames")
        self.chk_auto_cap.setChecked(True)
        self.chk_auto_cap.setCursor(Qt.CursorShape.PointingHandCursor)
        self.chk_auto_cap.toggled.connect(self._toggle_auto_capture)
        r_lay.addWidget(self.chk_auto_cap)

        cap_row = QHBoxLayout()
        cap_row.setSpacing(8)
        self.btn_capture = QPushButton("Capture frame now")
        self.btn_capture.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_capture.setEnabled(False)
        self.btn_capture.clicked.connect(self._capture_sample)
        space_cap = QLabel("Space")
        space_cap.setObjectName("keycap")
        space_cap.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
        cap_row.addWidget(self.btn_capture, stretch=1)
        cap_row.addWidget(space_cap)
        r_lay.addLayout(cap_row)

        prog_head = QHBoxLayout()
        prog_lbl = QLabel("Saved live samples")
        prog_lbl.setObjectName("mutedMeta")
        self.reg_prog_count = QLabel("0 / 5")
        self.reg_prog_count.setObjectName("monoMeta")
        prog_head.addWidget(prog_lbl)
        prog_head.addStretch(1)
        prog_head.addWidget(self.reg_prog_count)
        r_lay.addLayout(prog_head)

        self.reg_progress = QProgressBar()
        self.reg_progress.setRange(0, 5)
        self.reg_progress.setValue(0)
        r_lay.addWidget(self.reg_progress)

        r_lay.addStretch(1)
        body.addWidget(rail)
        outer.addLayout(body, stretch=1)
        return page

    # -----------------------------------------------------------------------
    # Page 2: Encrypted Vault
    # -----------------------------------------------------------------------
    def _build_vault_page(self) -> QWidget:
        page = QWidget()
        outer = QVBoxLayout(page)
        outer.setContentsMargins(0, 0, 0, 0)
        outer.setSpacing(0)

        header = QFrame()
        header.setObjectName("pageHeader")
        header.setFixedHeight(60)
        h_lay = QHBoxLayout(header)
        h_lay.setContentsMargins(24, 0, 24, 0)
        h_lay.setSpacing(12)

        title_lbl = QLabel("Encrypted vault")
        title_lbl.setObjectName("pageTitle")
        sub_lbl = QLabel("AES-256-GCM authenticated embeddings — zero raw photos saved")
        sub_lbl.setObjectName("pageSub")
        h_lay.addWidget(title_lbl)
        h_lay.addSpacing(8)
        h_lay.addWidget(sub_lbl)
        h_lay.addStretch(1)

        btn_refresh = QPushButton("Refresh")
        btn_refresh.setCursor(Qt.CursorShape.PointingHandCursor)
        btn_refresh.clicked.connect(self._refresh_vault_table)
        btn_delete = QPushButton("Delete selected")
        btn_delete.setObjectName("dangerBtn")
        btn_delete.setCursor(Qt.CursorShape.PointingHandCursor)
        btn_delete.clicked.connect(self._delete_selected_identity)
        h_lay.addWidget(btn_refresh)
        h_lay.addWidget(btn_delete)
        outer.addWidget(header)

        body = QVBoxLayout()
        body.setContentsMargins(24, 20, 24, 20)
        body.setSpacing(16)

        self.vault_table = QTableWidget(0, 5)
        self.vault_table.setHorizontalHeaderLabels(["Student ID", "First name", "Last name", "Samples", "Updated (UTC)"])
        self.vault_table.horizontalHeader().setSectionResizeMode(QHeaderView.ResizeMode.Stretch)
        self.vault_table.verticalHeader().setVisible(False)
        self.vault_table.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        self.vault_table.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        body.addWidget(self.vault_table, stretch=1)

        # Model Integrity Strip
        sec_card = QFrame()
        sec_card.setObjectName("card")
        sec_lay = QHBoxLayout(sec_card)
        sec_lay.setContentsMargins(20, 14, 20, 14)
        sec_lay.setSpacing(12)

        sec_text = QVBoxLayout()
        sec_text.setSpacing(2)
        st_title = QLabel("Local ONNX model integrity")
        st_title.setObjectName("cardTitle")
        st_sub = QLabel("Pin SHA-256 hashes of your offline ONNX models to detect local tampering")
        st_sub.setObjectName("mutedMeta")
        sec_text.addWidget(st_title)
        sec_text.addWidget(st_sub)

        btn_pin = QPushButton("Pin SHA-256 hashes")
        btn_pin.setCursor(Qt.CursorShape.PointingHandCursor)
        btn_pin.clicked.connect(self._pin_model_hashes)
        btn_verify = QPushButton("Verify now")
        btn_verify.setCursor(Qt.CursorShape.PointingHandCursor)
        btn_verify.clicked.connect(self._verify_model_hashes)

        sec_lay.addLayout(sec_text, stretch=1)
        sec_lay.addWidget(btn_pin)
        sec_lay.addWidget(btn_verify)
        body.addWidget(sec_card)

        outer.addLayout(body, stretch=1)
        return page

    # -----------------------------------------------------------------------
    # Page 3: Hardware & Recognition Settings
    # -----------------------------------------------------------------------
    def _build_settings_page(self) -> QWidget:
        page = QWidget()
        outer = QVBoxLayout(page)
        outer.setContentsMargins(0, 0, 0, 0)
        outer.setSpacing(0)

        header = QFrame()
        header.setObjectName("pageHeader")
        header.setFixedHeight(60)
        h_lay = QHBoxLayout(header)
        h_lay.setContentsMargins(24, 0, 24, 0)
        h_lay.setSpacing(12)

        title_lbl = QLabel("Settings")
        title_lbl.setObjectName("pageTitle")
        sub_lbl = QLabel("Ryzen 5 5500U CPU and RTX 3050 4 GB VRAM allocation")
        sub_lbl.setObjectName("pageSub")
        h_lay.addWidget(title_lbl)
        h_lay.addSpacing(8)
        h_lay.addWidget(sub_lbl)
        h_lay.addStretch(1)

        self.btn_reload_engine = QPushButton("Apply and reload engine")
        self.btn_reload_engine.setObjectName("primaryBtn")
        self.btn_reload_engine.setCursor(Qt.CursorShape.PointingHandCursor)
        self.btn_reload_engine.clicked.connect(self._reload_engine)
        h_lay.addWidget(self.btn_reload_engine)
        outer.addWidget(header)

        # Card 1: Compute & Models
        c1 = QFrame()
        c1.setObjectName("card")
        c1_lay = QVBoxLayout(c1)
        c1_lay.setContentsMargins(20, 20, 20, 20)
        c1_lay.setSpacing(14)

        c1_title = QLabel("Compute and local model")
        c1_title.setObjectName("cardTitle")
        c1_lay.addWidget(c1_title)

        f1 = QFormLayout()
        f1.setSpacing(12)
        self.cmb_model = QComboBox()
        self.cmb_model.addItems(["buffalo_l", "buffalo_s"])
        self.cmb_det_size = QComboBox()
        self.cmb_det_size.addItems(["640", "960", "1280", "480", "320"])
        self.cmb_device = QComboBox()
        self.cmb_device.addItems(["RTX 3050 GPU (CUDA)", "Ryzen 5 5500U (CPU only)"])
        self.spn_vram = QSpinBox()
        self.spn_vram.setRange(512, 3072)
        self.spn_vram.setSingleStep(128)
        self.spn_vram.setValue(core.RTX3050_VRAM_LIMIT_MB)
        self.spn_vram.setSuffix(" MB")
        self.spn_threads = QSpinBox()
        self.spn_threads.setRange(1, 12)
        self.spn_threads.setValue(core.RYZEN_PHYSICAL_CORES)

        f1.addRow("Model pack", self.cmb_model)
        f1.addRow("Detector input (px)", self.cmb_det_size)
        f1.addRow("Execution device", self.cmb_device)
        f1.addRow("GPU VRAM cap", self.spn_vram)
        f1.addRow("CPU intra-op threads", self.spn_threads)
        c1_lay.addLayout(f1)

        note1 = QLabel(
            "One shared GPU session serves both CCTVs round-robin to stay within the 4 GB VRAM budget. "
            "Use 960 px detector size for smaller distant faces across a wider room."
        )
        note1.setObjectName("mutedMeta")
        note1.setWordWrap(True)
        c1_lay.addWidget(note1)
        c1_lay.addStretch(1)

        # Card 2: Recognition & Anti-Spoof Policy
        c2 = QFrame()
        c2.setObjectName("card")
        c2_lay = QVBoxLayout(c2)
        c2_lay.setContentsMargins(20, 20, 20, 20)
        c2_lay.setSpacing(14)

        c2_title = QLabel("Recognition and security policy")
        c2_title.setObjectName("cardTitle")
        c2_lay.addWidget(c2_title)

        f2 = QFormLayout()
        f2.setSpacing(12)
        self.spn_thresh = QDoubleSpinBox()
        self.spn_thresh.setRange(0.25, 0.85)
        self.spn_thresh.setSingleStep(0.02)
        self.spn_thresh.setValue(core.DEFAULT_SIM_THRESHOLD)
        self.spn_thresh.valueChanged.connect(self._push_live_thresholds)

        self.spn_margin = QDoubleSpinBox()
        self.spn_margin.setRange(0.0, 0.30)
        self.spn_margin.setSingleStep(0.01)
        self.spn_margin.setValue(core.DEFAULT_MARGIN_THRESHOLD)
        self.spn_margin.valueChanged.connect(self._push_live_thresholds)

        self.spn_stride = QSpinBox()
        self.spn_stride.setRange(1, 6)
        self.spn_stride.setValue(2)
        self.spn_stride.valueChanged.connect(self._push_live_thresholds)

        f2.addRow("Similarity threshold", self.spn_thresh)
        f2.addRow("2nd-best identity margin", self.spn_margin)
        f2.addRow("CCTV inference stride", self.spn_stride)
        c2_lay.addLayout(f2)

        self.chk_active_liveness = QCheckBox("Require randomized head-turn + eye-blink liveness on registration")
        self.chk_active_liveness.setChecked(True)
        self.chk_active_liveness.setCursor(Qt.CursorShape.PointingHandCursor)

        self.chk_verify_on_load = QCheckBox("Verify ONNX SHA-256 manifest on startup")
        self.chk_verify_on_load.setChecked(core.DEFAULT_MANIFEST_FILE.is_file())
        self.chk_verify_on_load.setCursor(Qt.CursorShape.PointingHandCursor)

        c2_lay.addWidget(self.chk_active_liveness)
        c2_lay.addWidget(self.chk_verify_on_load)
        c2_lay.addStretch(1)

        body_outer = QVBoxLayout()
        body_outer.setContentsMargins(24, 20, 24, 20)
        body_outer.setSpacing(16)

        cards_row = QHBoxLayout()
        cards_row.setSpacing(20)
        cards_row.addWidget(c1, stretch=1)
        cards_row.addWidget(c2, stretch=1)
        body_outer.addLayout(cards_row)

        # Quiet bottom hardware profile reference strip (eliminates dead empty band)
        hw_ref = QFrame()
        hw_ref.setObjectName("card")
        hw_lay = QHBoxLayout(hw_ref)
        hw_lay.setContentsMargins(20, 14, 20, 14)
        hw_lay.setSpacing(24)
        for heading, val in (
            ("CPU target", "Ryzen 5 5500U  (6 physical / 12 logical)"),
            ("GPU target", "RTX 3050 Laptop  (4 GB VRAM, capped 1.5 GB)"),
            ("Liveness layers", "FFT Moire + Bezel + Skin Chroma + Head Turn + 106-pt Blink"),
            ("Network policy", "100% Offline AI + LAN-only RTSP"),
        ):
            col_box = QVBoxLayout()
            col_box.setSpacing(2)
            hl = QLabel(heading)
            hl.setObjectName("mutedMeta")
            vl = QLabel(val)
            vl.setObjectName("monoMeta")
            col_box.addWidget(hl)
            col_box.addWidget(vl)
            hw_lay.addLayout(col_box, stretch=1)
        body_outer.addWidget(hw_ref)
        body_outer.addStretch(1)

        outer.addLayout(body_outer, stretch=1)
        return page

    # -----------------------------------------------------------------------
    # Engine Lifecycle
    # -----------------------------------------------------------------------
    def _retire(self, worker: QThread) -> None:
        """Stop a worker without freezing the window while a slow camera closes."""
        worker.stop()
        if not worker.wait(500):
            # Dropping a running QThread crashes the app, so keep it until it ends
            self._retired.append(worker)

    def _cameras_released(self) -> bool:
        self._retired = [w for w in self._retired if not w.wait(1500)]
        if self._retired:
            self.status_bar.showMessage("The previous camera is still closing. Try again in a few seconds.")
        return not self._retired

    def _push_view_sizes(self) -> None:
        """Tell the workers how large each view is, so they render exactly that."""
        if self.cctv_worker is not None:
            for slot, panel in enumerate(self.cam_panels):
                self.cctv_worker.outbox.set_view(slot, panel.canvas.view_size())
        if self.reg_worker is not None:
            self.reg_worker.outbox.set_view(0, self.reg_canvas.view_size())

    def changeEvent(self, event: Any) -> None:
        super().changeEvent(event)
        if event.type() == QEvent.Type.WindowStateChange:
            self._push_view_sizes()

    def _on_camera_window_opened(self, window: CameraWindow) -> None:
        self._set_expanded(None)
        QShortcut(QKeySequence("B"), window, activated=self.chk_blur.toggle)

    def _reload_engine(self) -> None:
        self._stop_cctv()
        self._stop_registration()
        # Free the old models first: a 4 GB card may not hold two engines at once
        self.engine = None
        gc.collect()

        self.btn_start_cctv.setEnabled(False)
        self.btn_start_reg.setEnabled(False)
        self.btn_reload_engine.setEnabled(False)
        self._set_engine_status(COLOR_CAUTION, "Loading engine")
        self.status_bar.showMessage("Loading local ONNX models onto GPU/CPU")

        self.loader_thread = EngineLoaderThread(
            model_name=self.cmb_model.currentText(),
            use_gpu=(self.cmb_device.currentIndex() == 0),
            vram_mb=self.spn_vram.value(),
            det_size=int(self.cmb_det_size.currentText()),
            det_thresh=core.DEFAULT_DET_THRESHOLD,
            cpu_threads=self.spn_threads.value(),
            verify_models=self.chk_verify_on_load.isChecked(),
        )
        self.loader_thread.loaded.connect(self._on_engine_loaded)
        self.loader_thread.failed.connect(self._on_engine_failed)
        self.loader_thread.start()

    def _on_engine_loaded(self, engine: core.LocalFaceEngine) -> None:
        self.engine = engine
        self.btn_start_cctv.setEnabled(True)
        self.btn_start_reg.setEnabled(True)
        self.btn_reload_engine.setEnabled(True)

        det_sz = self.loader_thread.det_size
        if engine.using_gpu:
            self._set_engine_status(COLOR_POSITIVE, "RTX 3050 CUDA")
        else:
            self._set_engine_status(COLOR_CAUTION, "Ryzen 5 5500U CPU")
        self.hw_detail_lbl.setText(f"{engine.model_path.name}  {det_sz}px")
        self.status_bar.showMessage(f"Local engine ready ({engine.model_path.name}, offline)")

    def _on_engine_failed(self, err: str) -> None:
        self.btn_reload_engine.setEnabled(True)
        self._set_engine_status(COLOR_NEGATIVE, "Engine error")
        self.status_bar.showMessage(f"Engine error: {err}")
        QMessageBox.critical(self, "Local AI engine error", err)

    def _push_live_thresholds(self) -> None:
        if self.cctv_worker is not None:
            self.cctv_worker.set_thresholds(
                self.spn_thresh.value(),
                self.spn_margin.value(),
                self.spn_stride.value(),
            )

    # -----------------------------------------------------------------------
    # Dual-CCTV Monitor Handlers
    # -----------------------------------------------------------------------
    def _set_empty_presence(self) -> None:
        self._presence_lines: list[str] = []
        self.presence_list.clear()
        item = QListWidgetItem("No enrolled students detected")
        item.setForeground(QColor(COLOR_TEXT_MUTED))
        self.presence_list.addItem(item)
        self.presence_count_lbl.setText("0")

    def _apply_camera_config(self, path: Path) -> int:
        # Placeholders such as ${CCTV1_PASS} stay as written, so Save never stores the password
        cams = core.load_cctv_config(path, expand_env=False)
        for i, (name_edit, src_edit) in enumerate(
            ((self.cam1_name, self.cam1_src), (self.cam2_name, self.cam2_src))
        ):
            if i < len(cams):
                name_edit.setText(cams[i]["name"])
                src_edit.setText(str(cams[i]["source"]))
            else:
                src_edit.clear()
        return len(cams)

    def _load_saved_camera_defaults(self) -> None:
        if core.DEFAULT_CAMERAS_CONFIG.is_file():
            try:
                self._apply_camera_config(core.DEFAULT_CAMERAS_CONFIG)
            except Exception as exc:
                logger.warning("Could not auto-load cameras.json: %s", exc)

    def _load_cameras_dialog(self) -> None:
        path, _ = QFileDialog.getOpenFileName(self, "Open cameras config", str(SCRIPT_DIR), "JSON Files (*.json)")
        if not path:
            return
        try:
            count = self._apply_camera_config(Path(path))
            extra = ", using the first 2" if count > 2 else ""
            self.status_bar.showMessage(f"Loaded {count} camera(s) from {Path(path).name}{extra}")
        except Exception as exc:
            QMessageBox.warning(self, "Config load error", str(exc))

    def _save_cameras_config(self) -> None:
        cams = []
        try:
            for slot, name_edit, src_edit in self._camera_fields():
                source = src_edit.text().strip()
                if source:
                    name = core.sanitize_identity_name(name_edit.text().strip() or f"CCTV-{slot + 1}")
                    cams.append({"name": name, "source": source})
            if not cams:
                raise ValueError("Enter at least one camera source before saving.")
            payload = json.dumps({"cameras": cams}, indent=2).encode("utf-8")
            core.atomic_write_bytes(core.DEFAULT_CAMERAS_CONFIG, payload, restrict_acl=True)
        except (ValueError, OSError) as exc:
            QMessageBox.warning(self, "Cameras not saved", str(exc))
            return
        self.status_bar.showMessage(f"Saved user-restricted {core.DEFAULT_CAMERAS_CONFIG.name}")

    def _camera_fields(self) -> tuple[tuple[int, QLineEdit, QLineEdit], ...]:
        return (0, self.cam1_name, self.cam1_src), (1, self.cam2_name, self.cam2_src)

    def _read_camera_specs(self) -> list[dict[str, Any]]:
        """Build the camera list from the form. Raises ValueError with a readable message."""
        specs: list[dict[str, Any]] = []
        for slot, name_edit, src_edit in self._camera_fields():
            raw = src_edit.text().strip()
            if not raw:
                continue
            try:
                name = core.sanitize_identity_name(name_edit.text().strip() or f"CCTV-{slot + 1}")
                source = core.parse_camera_source(core._expand_env_placeholders(raw))
            except (ValueError, KeyError) as exc:
                raise ValueError(f"Cam {slot + 1}: {exc.args[0]}") from exc
            specs.append({"slot": slot, "name": name, "source": source})
        if not specs:
            raise ValueError("Enter at least one LAN RTSP URL or webcam index (e.g. 0).")
        if len(specs) == 2:
            if specs[0]["source"] == specs[1]["source"]:
                raise ValueError("Cam 1 and Cam 2 use the same source. Give each its own, or clear one.")
            if specs[0]["name"].lower() == specs[1]["name"].lower():
                raise ValueError("Cam 1 and Cam 2 have the same name. Rename one so the log can tell them apart.")
        return specs

    def _start_cctv(self) -> None:
        if self.engine is None or self.vault is None:
            return
        try:
            specs = self._read_camera_specs()
        except ValueError as exc:
            QMessageBox.warning(self, "Check the camera sources", str(exc))
            return
        self._stop_registration()
        if not self._cameras_released():
            return

        self.cctv_worker = CCTVMonitorWorker(
            engine=self.engine,
            engine_lock=self.engine_lock,
            vault=self.vault,
            vault_lock=self.vault_lock,
            cam_specs=specs,
            threshold=self.spn_thresh.value(),
            margin=self.spn_margin.value(),
            stride=self.spn_stride.value(),
            blur_unknown=self.chk_blur.isChecked(),
            enable_audit=self.chk_audit.isChecked(),
        )
        self.cctv_worker.frame_ready.connect(self._on_cctv_frame)
        self.cctv_worker.presence_update.connect(self._on_presence_update)
        self.cctv_worker.event_logged.connect(self._on_event_logged)
        self.cctv_worker.camera_status.connect(self._on_camera_status)
        self.cctv_worker.error_occurred.connect(self._on_cctv_error)
        self._push_view_sizes()
        self.cctv_worker.start()

        self.btn_start_cctv.setEnabled(False)
        self.btn_stop_cctv.setEnabled(True)
        used = {spec["slot"] for spec in specs}
        for slot, panel in enumerate(self.cam_panels):
            if slot not in used:
                panel.canvas.clear_feed(f"{panel.title} unused\nEnter a source above to add it")
        self.status_bar.showMessage(f"Room monitor active ({len(specs)} feed{'s' if len(specs) != 1 else ''})")

    def _stop_cctv(self) -> None:
        if self.cctv_worker is not None:
            self._retire(self.cctv_worker)
            self.cctv_worker = None
        self.btn_start_cctv.setEnabled(self.engine is not None)
        self.btn_stop_cctv.setEnabled(False)
        for panel in self.cam_panels:
            panel.canvas.clear_feed()
        self._set_empty_presence()

    # Signals from a stopped worker can still be queued, so each handler checks the sender
    def _on_cctv_frame(self, slot: int) -> None:
        worker = self.sender()
        if worker is self.cctv_worker and worker is not None:
            image = worker.outbox.take(slot)
            if image is not None:
                self.cam_panels[slot].canvas.set_frame(image)

    def _on_camera_status(self, slot: int, message: str) -> None:
        if self.sender() is self.cctv_worker:
            self.cam_panels[slot].canvas.clear_feed(message)

    def _on_presence_update(self, presence: dict[str, tuple[str, float]]) -> None:
        if self.sender() is not self.cctv_worker:
            return
        lines = [
            f"{label}  —  {cam_name}  ({sim * 100:.0f}%)"
            for label, (cam_name, sim) in sorted(presence.items())
        ]
        if lines == self._presence_lines:
            return
        if not lines:
            self._set_empty_presence()
            return
        if not self._presence_lines:
            self.presence_list.clear()
        # Edit rows in place, so the list keeps its scroll position
        while self.presence_list.count() > len(lines):
            self.presence_list.takeItem(self.presence_list.count() - 1)
        for row, line in enumerate(lines):
            if row < self.presence_list.count():
                self.presence_list.item(row).setText(line)
            else:
                item = QListWidgetItem(line)
                item.setForeground(QColor(COLOR_POSITIVE))
                self.presence_list.addItem(item)
        self._presence_lines = lines
        self.presence_count_lbl.setText(str(len(lines)))

    def _on_event_logged(self, ts: str, cam_name: str, student_id: str, full_name: str, sim: float) -> None:
        self.events_table.insertRow(0)
        mono_font = QFont("Cascadia Mono", 9)
        t_item = QTableWidgetItem(ts)
        t_item.setFont(mono_font)
        t_item.setForeground(QColor(COLOR_TEXT_SECONDARY))

        c_item = QTableWidgetItem(cam_name)
        sid_item = QTableWidgetItem(student_id)
        sid_item.setFont(mono_font)
        name_item = QTableWidgetItem(full_name)
        m_item = QTableWidgetItem(f"{sim * 100:.1f}%")
        m_item.setFont(mono_font)

        col = QColor(COLOR_POSITIVE if full_name != "Unknown" else COLOR_NEGATIVE)
        sid_item.setForeground(col)
        name_item.setForeground(col)

        self.events_table.setItem(0, 0, t_item)
        self.events_table.setItem(0, 1, c_item)
        self.events_table.setItem(0, 2, sid_item)
        self.events_table.setItem(0, 3, name_item)
        self.events_table.setItem(0, 4, m_item)
        if self.events_table.rowCount() > 100:
            self.events_table.removeRow(100)

    def _on_cctv_error(self, msg: str) -> None:
        if self.sender() is not self.cctv_worker:
            return
        self._stop_cctv()
        QMessageBox.warning(self, "Room monitor error", msg)

    def _on_blur_toggled(self, checked: bool) -> None:
        if self.cctv_worker is not None:
            self.cctv_worker.set_blur_unknown(checked)

    def _on_audit_toggled(self, checked: bool) -> None:
        if self.cctv_worker is not None:
            self.cctv_worker.set_audit(checked)

    def _toggle_blur_shortcut(self) -> None:
        if self.pages.currentIndex() == 0:
            self.chk_blur.toggle()

    # -----------------------------------------------------------------------
    # Live Anti-Spoof 4K Registration Handlers
    # -----------------------------------------------------------------------
    def _read_student_fields(self) -> tuple[str, str, str]:
        first = core.sanitize_person_name(self.reg_first_edit.text(), "First name")
        last = core.sanitize_person_name(self.reg_last_edit.text(), "Last name")
        sid = core.sanitize_student_id(self.reg_sid_edit.text())
        return first, last, sid

    def _reset_liveness_checklist(self) -> None:
        self.step_passive.set_state("waiting")
        self.step_turn.set_state("waiting")
        self.step_blink.set_state("waiting")
        self._set_banner(None, "")

    def _set_banner(self, text: Optional[str], style: str) -> None:
        # Runs for every camera frame; restyling is slow, so only do it on a change
        if text is not None:
            self.pose_banner.setText(text)
        if self.pose_banner.styleSheet() != style:
            self.pose_banner.setStyleSheet(style)

    def _start_registration(self) -> None:
        if self.engine is None or self.vault is None:
            return
        try:
            first, last, sid = self._read_student_fields()
        except ValueError as exc:
            QMessageBox.warning(self, "Invalid student details", str(exc))
            return

        self._stop_cctv()
        if not self._cameras_released():
            return
        target = self.reg_samples_spin.value()
        self.reg_progress.setRange(0, target)
        self.reg_progress.setValue(0)
        self.reg_prog_count.setText(f"0 / {target}")
        self._reset_liveness_checklist()
        self.pose_banner.setText("Position your face inside the center reticle to start liveness check")

        self.reg_worker = RegistrationWorker(
            engine=self.engine,
            engine_lock=self.engine_lock,
            vault=self.vault,
            vault_lock=self.vault_lock,
            camera_index=self.reg_cam_spin.value(),
            use_4k=self.chk_4k.isChecked(),
            first_name=first,
            last_name=last,
            student_id=sid,
            target_samples=target,
            auto_enabled=self.chk_auto_cap.isChecked(),
            require_liveness=self.chk_active_liveness.isChecked(),
        )
        self.reg_worker.frame_ready.connect(self._on_reg_frame)
        self.reg_worker.liveness_update.connect(self._on_liveness_update)
        self.reg_worker.sample_captured.connect(self._on_sample_captured)
        self.reg_worker.enrollment_done.connect(self._on_enrollment_done)
        self.reg_worker.error_occurred.connect(self._on_reg_error)
        self._push_view_sizes()
        self.reg_worker.start()

        self.btn_start_reg.setEnabled(False)
        self.btn_stop_reg.setEnabled(True)
        self.btn_capture.setEnabled(True)
        self.space_shortcut.setEnabled(True)
        self.status_bar.showMessage(f"Live registration active for {first} {last} ({sid})")

    def _stop_registration(self) -> None:
        if self.reg_worker is not None:
            self._retire(self.reg_worker)
            self.reg_worker = None
        self.btn_start_reg.setEnabled(self.engine is not None)
        self.btn_stop_reg.setEnabled(False)
        self.btn_capture.setEnabled(False)
        self.space_shortcut.setEnabled(False)
        self.reg_canvas.clear_feed()
        self.quality_lbl.setText("Camera stopped")
        self.quality_num.setText("0/100")
        self.quality_bar.setValue(0)
        self._reset_liveness_checklist()

    def _on_reg_frame(self, slot: int) -> None:
        worker = self.sender()
        if worker is self.reg_worker and worker is not None:
            image = worker.outbox.take(slot)
            if image is not None:
                self.reg_canvas.set_frame(image)

    def _capture_sample(self) -> None:
        if self.reg_worker is not None:
            self.reg_worker.request_capture()

    def _on_space_shortcut(self) -> None:
        if self.pages.currentIndex() == 1 and self.reg_worker is not None:
            self._capture_sample()

    def _toggle_auto_capture(self, checked: bool) -> None:
        if self.reg_worker is not None:
            self.reg_worker.set_auto_capture(checked)

    def _on_liveness_update(
        self,
        state: core.LivenessState,
        reason: str,
        accepted: bool,
        score: int,
        bg_count: int,
    ) -> None:
        if self.sender() is not self.reg_worker:
            return
        # Update 3-step Anti-Spoof Checklist
        if state.spoof_blocked:
            self.step_passive.set_state("blocked", "Spoof")
            self._set_banner(
                state.prompt,
                f"border-color: {COLOR_NEGATIVE}; color: {COLOR_NEGATIVE};",
            )
        else:
            self.step_passive.set_state("passed" if state.passive_ok else "active", "Real skin" if state.passive_ok else "Checking")

            if state.head_turn_ok:
                self.step_turn.set_state("passed")
            elif state.stage in ("TURN_LEFT", "TURN_RIGHT"):
                dir_lbl = "Turn left" if state.stage == "TURN_LEFT" else "Turn right"
                self.step_turn.set_state("active", dir_lbl)
            else:
                self.step_turn.set_state("waiting")

            if state.blink_ok:
                self.step_blink.set_state("passed")
            elif state.stage == "BLINK":
                self.step_blink.set_state("active", "Blink once")
            else:
                self.step_blink.set_state("waiting")

            if state.is_live_verified:
                captured = self.reg_progress.value()
                target = self.reg_progress.maximum()
                pose_hint = core.ENROLL_POSE_PROMPTS[captured % len(core.ENROLL_POSE_PROMPTS)]
                self._set_banner(
                    f"Live verified — sample {min(captured + 1, target)} of {target}: {pose_hint}",
                    f"border-color: {COLOR_POSITIVE}; color: {COLOR_TEXT_PRIMARY};",
                )
            else:
                self._set_banner(
                    state.prompt,
                    f"border-color: {COLOR_CAUTION}; color: {COLOR_TEXT_PRIMARY};",
                )

        bg_note = f"  ({bg_count} background ignored)" if bg_count else ""
        self.quality_lbl.setText(reason + bg_note)
        clamped = max(0, min(100, score))
        self.quality_num.setText(f"{clamped}/100")
        self.quality_bar.setValue(clamped)

    def _on_sample_captured(self, captured: int, target: int, info: str) -> None:
        if self.sender() is self.reg_worker:
            self.reg_progress.setValue(captured)
            self.reg_prog_count.setText(f"{captured} / {target}")
        self.status_bar.showMessage(info)
        self._refresh_vault_table()

    def _on_enrollment_done(self, display_label: str, count: int) -> None:
        if self.sender() is not self.reg_worker:
            return
        self._stop_registration()
        self._refresh_vault_table()
        QMessageBox.information(
            self,
            "Registration complete",
            f"Verified live liveness and encrypted {count} recommended samples for {display_label}.",
        )

    def _on_reg_error(self, msg: str) -> None:
        if self.sender() is not self.reg_worker:
            return
        self._stop_registration()
        QMessageBox.warning(self, "Registration error", msg)

    # -----------------------------------------------------------------------
    # Vault & Model Integrity Handlers
    # -----------------------------------------------------------------------
    def _refresh_vault_table(self) -> None:
        if self.vault is None:
            return
        with self.vault_lock:
            records = sorted(self.vault.records.items())
        self.vault_table.setRowCount(len(records))
        mono_font = QFont("Cascadia Mono", 9)
        for row, (_sid, rec) in enumerate(records):
            sid_item = QTableWidgetItem(rec.student_id)
            sid_item.setFont(mono_font)
            cnt_item = QTableWidgetItem(str(len(rec.embeddings)))
            cnt_item.setFont(mono_font)
            ts_item = QTableWidgetItem(rec.updated_at.replace("T", " ")[:19])
            ts_item.setFont(mono_font)
            ts_item.setForeground(QColor(COLOR_TEXT_SECONDARY))

            self.vault_table.setItem(row, 0, sid_item)
            self.vault_table.setItem(row, 1, QTableWidgetItem(rec.first_name))
            self.vault_table.setItem(row, 2, QTableWidgetItem(rec.last_name))
            self.vault_table.setItem(row, 3, cnt_item)
            self.vault_table.setItem(row, 4, ts_item)
        plural = "student" if len(records) == 1 else "students"
        self.vault_count_lbl.setText(f"{len(records)} {plural} enrolled")

    def _delete_selected_identity(self) -> None:
        if self.vault is None:
            return
        rows = self.vault_table.selectionModel().selectedRows()
        if not rows:
            return
        row_idx = rows[0].row()
        sid = self.vault_table.item(row_idx, 0).text()
        first = self.vault_table.item(row_idx, 1).text()
        last = self.vault_table.item(row_idx, 2).text()
        ans = QMessageBox.question(
            self,
            "Delete student",
            f"Permanently delete {first} {last} ({sid}) from the encrypted vault?",
        )
        if ans == QMessageBox.StandardButton.Yes:
            try:
                with self.vault_lock:
                    self.vault.delete_identity(sid)
            except Exception as exc:
                QMessageBox.critical(self, "Student not deleted", f"The vault could not be saved. {exc}")
                return
            self._refresh_vault_table()
            self.status_bar.showMessage(f"Deleted {first} {last} ({sid})")

    def _pin_model_hashes(self) -> None:
        try:
            mdir = core.resolve_local_model_dir(self.cmb_model.currentText())
            hashes = core.build_model_manifest(mdir, core.DEFAULT_MANIFEST_FILE)
            self.chk_verify_on_load.setChecked(True)
            QMessageBox.information(
                self,
                "Model hashes pinned",
                f"Recorded SHA-256 hashes for {len(hashes)} local ONNX files.",
            )
        except Exception as exc:
            QMessageBox.critical(self, "Hash pin failed", str(exc))

    def _verify_model_hashes(self) -> None:
        try:
            mdir = core.resolve_local_model_dir(self.cmb_model.currentText())
            core.verify_model_manifest(mdir, core.DEFAULT_MANIFEST_FILE)
            QMessageBox.information(
                self,
                "Integrity verified",
                f"All local ONNX models in {mdir.name} match the trusted SHA-256 manifest.",
            )
        except Exception as exc:
            QMessageBox.critical(self, "Integrity check failed", str(exc))

    def closeEvent(self, event: Any) -> None:
        for panel in self.cam_panels:
            if panel.window_view is not None:
                panel.window_view.close()
        self._set_expanded(None)
        self._save_layout()
        self.hide()
        self._stop_cctv()
        self._stop_registration()
        event.accept()

    def background_threads_done(self) -> bool:
        """Give threads that are still closing a camera or loading models time to end."""
        threads = [*self._retired, *([self.loader_thread] if self.loader_thread else [])]
        return all([thread.wait(5000) for thread in threads])


def _report_unhandled(exc_type: Any, exc: BaseException, tb: Any) -> None:
    """PyQt6 aborts the whole app on an unhandled exception; log and show it instead."""
    logger.error("Unhandled error", exc_info=(exc_type, exc, tb))
    if threading.current_thread() is threading.main_thread() and QApplication.instance() is not None:
        QMessageBox.critical(None, "Unexpected error", f"{exc_type.__name__}: {exc}")


def main() -> int:
    sys.excepthook = _report_unhandled
    app = QApplication(sys.argv)
    app.setStyle("Fusion")
    app.setStyleSheet(GRAPHITE_STYLESHEET)
    window = SecureFaceApp()
    window.show()
    code = app.exec()
    if not window.background_threads_done():
        # A driver call is stuck. Destroying its QThread would crash, so exit directly;
        # vault writes are atomic, so nothing can be left half-written.
        logging.shutdown()
        os._exit(code)
    return code


if __name__ == "__main__":
    sys.exit(main())
