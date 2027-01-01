"""Linux window adapter. The shared frontend renders the title bar."""
import json
import os
import signal
import sys
import tempfile
from urllib.parse import urlsplit

import gi

gi.require_version("Gdk", "3.0")
gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gdk, Gio, GLib, Gtk, WebKit2


def restore_window(window, config):
    display = window.get_display()
    area = display.get_primary_monitor() or display.get_monitor(0)
    width, height = config["size"]
    x = y = None
    maximized = False
    try:
        with open(config["state_path"], "rb") as file:
            data = file.read(4097)
            if len(data) > 4096:
                raise ValueError("Oversized window state")
            state = json.loads(data)
        if (not isinstance(state, dict) or
                any(type(state.get(key)) is not int or abs(state[key]) > 1000000
                    for key in ("x", "y", "width", "height")) or
                min(state["width"], state["height"]) <= 0):
            raise ValueError("Invalid bounds")
        width, height = state["width"], state["height"]
        maximized = state.get("maximized") is True
        cx, cy = state["x"] + width // 2, state["y"] + height // 2
        for i in range(display.get_n_monitors()):
            monitor = display.get_monitor(i)
            rect = monitor.get_geometry()
            if rect.x <= cx < rect.x + rect.width and rect.y <= cy < rect.y + rect.height:
                area = monitor
                x, y = state["x"], state["y"]
                break
    except (OSError, ValueError, RecursionError):
        pass

    # GDK reports logical coordinates. On Wayland placement is compositor-owned.
    min_width, min_height = config["minimum_size"]
    if area:
        work = area.get_workarea()
        min_width = min(min_width, work.width)
        min_height = min(min_height, work.height)
        width = min(max(width, min_width), work.width)
        height = min(max(height, min_height), work.height)
        x = (work.x + (work.width - width) // 2 if x is None else
             min(max(x, work.x), work.x + work.width - width))
        y = (work.y + (work.height - height) // 2 if y is None else
             min(max(y, work.y), work.y + work.height - height))
        window.move(x, y)
    window.set_default_size(width, height)
    window.set_size_request(min_width, min_height)
    if maximized:
        window.maximize()
    return {"x": x or 0, "y": y or 0, "width": width, "height": height,
            "maximized": maximized}


def save_window(path, state):
    temp = None
    try:
        with tempfile.NamedTemporaryFile(dir=os.path.dirname(path), mode="w", delete=False) as file:
            temp = file.name
            json.dump(state, file)
        os.replace(temp, path)
    except OSError as error:
        print(error, file=sys.stderr)
        if temp:
            try:
                os.unlink(temp)
            except OSError:
                pass


def configure_frame(window, view, manager):
    # Allow the document to clip the complete GTK client, including menus.
    # Never cut a second curve into an opaque window surface.
    screen = window.get_screen()
    visual = screen.get_rgba_visual()
    if visual is not None and screen.is_composited():
        window.set_visual(visual)
        window.set_app_paintable(True)
        view.set_background_color(Gdk.RGBA(0, 0, 0, 0))
        manager.add_script(WebKit2.UserScript.new(
            "if (window.castoriceWindow) document.documentElement.classList.add('transparent-frame');",
            WebKit2.UserContentInjectedFrames.TOP_FRAME,
            WebKit2.UserScriptInjectionTime.END, None, None,
        ))
        return

    # Non-composited X11 sessions can still shape the native window. Some
    # minimal GTK installations have no Cairo bindings or shape extension.
    if not window.get_display().supports_shapes():
        return
    try:
        import cairo
        gi.require_foreign("cairo")
    except ImportError:
        return

    def shape(widget, *_):
        native = widget.get_window()
        if native is None:
            return
        if native.get_state() & (Gdk.WindowState.MAXIMIZED | Gdk.WindowState.FULLSCREEN):
            native.shape_combine_region(None, 0, 0)
            return
        width, height = widget.get_allocated_width(), widget.get_allocated_height()
        radius = min(8, width // 2, height // 2)
        region = cairo.Region(cairo.RectangleInt(0, radius, width, height - 2 * radius))
        for y in range(radius):
            inset = round(radius - (radius ** 2 - (radius - y - 0.5) ** 2) ** 0.5)
            for row in (y, height - 1 - y):
                region.union(cairo.RectangleInt(inset, row, width - 2 * inset, 1))
        native.shape_combine_region(region, 0, 0)

    window.connect("realize", shape)
    window.connect("size-allocate", shape)
    window.connect("window-state-event", shape)


def main():
    config = json.load(sys.stdin)
    origin = config["url"]
    if not Gtk.init_check()[0]:
        raise RuntimeError("无法连接图形会话")

    window = Gtk.Window(title="Castorice-WebRuleAnalyzer")
    window.set_decorated(False)
    state = restore_window(window, config)
    window.connect("destroy", lambda *_: Gtk.main_quit())

    manager = WebKit2.UserContentManager()
    context = WebKit2.WebContext.new_ephemeral()
    view = WebKit2.WebView(web_context=context, user_content_manager=manager)
    configure_frame(window, view, manager)
    window.add(view)
    view.show()
    last_press = None
    closing = False

    def reveal():
        if not closing and not window.get_visible():
            window.show()
        return GLib.SOURCE_REMOVE

    def edge_at(x, y):
        if window.is_maximized():
            return None
        left, right = x < 5, x >= view.get_allocated_width() - 5
        top, bottom = y < 5, y >= view.get_allocated_height() - 5
        if top:
            return (Gdk.WindowEdge.NORTH_WEST if left else
                    Gdk.WindowEdge.NORTH_EAST if right else Gdk.WindowEdge.NORTH)
        if bottom:
            return (Gdk.WindowEdge.SOUTH_WEST if left else
                    Gdk.WindowEdge.SOUTH_EAST if right else Gdk.WindowEdge.SOUTH)
        if left:
            return Gdk.WindowEdge.WEST
        if right:
            return Gdk.WindowEdge.EAST
        return None

    def press(_view, event):
        nonlocal last_press
        if event.button != 1:
            return False
        last_press = (
            event.get_device(), event.button,
            int(event.x_root), int(event.y_root), event.time,
        )
        edge = edge_at(event.x, event.y)
        if edge is None:
            return False
        window.get_window().begin_resize_drag_for_device(edge, *last_press)
        return True

    def motion(_view, event):
        edge = edge_at(event.x, event.y)
        name = ("".join(part[0] for part in edge.value_nick.split("-")) + "-resize"
                if edge is not None else None)
        event.window.set_cursor(Gdk.Cursor.new_from_name(event.window.get_display(), name) if name else None)
        return False

    def open_directory(action):
        _, key, request = action.split(":", 2)
        path = config["directories"].get(key)
        if not path or not request or len(request) > 40 or closing:
            return
        status = "unavailable"
        try:
            if os.path.isdir(path) and os.path.realpath(path) == path:
                uri = Gio.File.new_for_path(path).get_uri()
                if Gio.AppInfo.launch_default_for_uri(uri, None):
                    status = "opened"
        except (GLib.Error, OSError):
            pass
        if status != "opened":
            # WebKit may no longer have clipboard activation after a native reply.
            try:
                clipboard = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
                clipboard.set_text(path, -1)
                clipboard.store()
                status = "copied"
            except (GLib.Error, AttributeError, RuntimeError):
                pass
        name = json.dumps("castorice-directory-" + request)
        js = f"window.dispatchEvent(new CustomEvent({name}, {{detail: {json.dumps(status)}}}));"
        view.evaluate_javascript(js, -1, None, None, None, None, None)

    def command(_manager, message):
        if not (view.get_uri() or "").startswith(origin + "/"):
            return
        action = message.get_js_value().to_string()
        if action == "ready":
            reveal()
            publish_maximized()
        elif action == "minimize":
            window.iconify()
        elif action == "toggle-maximize":
            (window.unmaximize if window.is_maximized() else window.maximize)()
        elif action == "close":
            window.close()
        elif action.startswith("open-directory:") and action.count(":") == 2:
            open_directory(action)
        elif action == "move" and last_press is not None:
            window.get_window().begin_move_drag_for_device(*last_press)

    def configure(_window, event):
        flags = window.get_window().get_state()
        if not (flags & (Gdk.WindowState.MAXIMIZED | Gdk.WindowState.ICONIFIED |
                         Gdk.WindowState.FULLSCREEN)) and not window.is_maximized():
            x, y = window.get_position()
            state.update(x=x, y=y, width=event.width, height=event.height)
        return False

    def publish_maximized():
        value = json.dumps(state["maximized"])
        js = f"window.dispatchEvent(new CustomEvent('castorice-window-state', {{detail: {value}}}));"
        view.evaluate_javascript(js, -1, None, None, None, None, None)

    def window_state(_window, event):
        if (event.changed_mask & (Gdk.WindowState.MAXIMIZED | Gdk.WindowState.ICONIFIED)
                and not (event.new_window_state & Gdk.WindowState.ICONIFIED)):
            state["maximized"] = bool(event.new_window_state & Gdk.WindowState.MAXIMIZED)
            publish_maximized()
        return False

    def navigation(_view, decision, kind):
        if kind not in (WebKit2.PolicyDecisionType.NAVIGATION_ACTION,
                        WebKit2.PolicyDecisionType.NEW_WINDOW_ACTION):
            return False
        action = decision.get_navigation_action()
        target = action.get_request().get_uri()
        if kind == WebKit2.PolicyDecisionType.NAVIGATION_ACTION and target.startswith(origin + "/"):
            return False
        decision.ignore()
        url = urlsplit(target)
        if (action.get_navigation_type() == WebKit2.NavigationType.LINK_CLICKED
                and url.scheme == "https" and url.hostname and url.username is None):
            try:
                Gio.AppInfo.launch_default_for_uri(target, None)
            except GLib.Error as error:
                print(error.message, file=sys.stderr)
        return True

    def close():
        window.close()
        return GLib.SOURCE_REMOVE

    def close_with_transition(_window, _event):
        nonlocal closing
        if closing:
            return True
        if window.get_visible():
            save_window(config["state_path"], state)
        if not window.get_visible() or not window.get_settings().get_property("gtk-enable-animations"):
            return False
        closing = True
        duration = config["close_transition_ms"]
        if window.is_composited():
            started = GLib.get_monotonic_time()

            def fade():
                progress = (GLib.get_monotonic_time() - started) / (duration * 1000)
                if progress >= 1:
                    window.destroy()
                    return GLib.SOURCE_REMOVE
                window.set_opacity(1 - progress**2)
                return GLib.SOURCE_CONTINUE

            GLib.timeout_add(16, fade)
        else:
            view.evaluate_javascript(config["closing_event"], -1, None, None, None, None, None)
            GLib.timeout_add(duration, window.destroy)
        return True

    manager.connect("script-message-received::castoriceWindow", command)
    manager.register_script_message_handler("castoriceWindow")
    manager.add_script(WebKit2.UserScript.new(
        config["init"], WebKit2.UserContentInjectedFrames.TOP_FRAME,
        WebKit2.UserScriptInjectionTime.START, None, None,
    ))
    view.connect("decide-policy", navigation)
    view.connect("button-press-event", press)
    view.connect("motion-notify-event", motion)
    window.connect("configure-event", configure)
    window.connect("window-state-event", window_state)
    window.connect("delete-event", close_with_transition)
    view.connect("web-process-terminated", lambda *_: close())
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, close)
    view.load_uri(origin + "/")
    GLib.timeout_add_seconds(5, reveal)
    Gtk.main()


if __name__ == "__main__":
    main()
