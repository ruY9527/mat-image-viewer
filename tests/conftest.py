"""pytest 公共配置：Qt 测试统一使用无头平台。"""

import os

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

import pytest
from PySide6.QtWidgets import QApplication


@pytest.fixture(scope="session")
def qapp():
    """提供会话级 QApplication，避免重复创建 Qt 应用。"""
    app = QApplication.instance()
    if app is None:
        app = QApplication([])
    return app
