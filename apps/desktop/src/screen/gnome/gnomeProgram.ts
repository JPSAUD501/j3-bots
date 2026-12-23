// SPDX-License-Identifier: AGPL-3.0-or-later

// The program that sees and uses the screen on GNOME under Wayland, run by
// `gjs`, which GNOME Shell itself depends on. It holds one session of the
// desktop portal, which gives both the monitor's PipeWire stream and the
// compositor's own socket for input. `gnome.ts` is the other side, and decides everything
// that takes a rule: when a picture is worth giving, what a character is
// typed with, whose an input was.
//
// Each line of stdin is one ask, `{ id, do, … }`, and each line of stdout one
// thing said, both in JSON. An ask is answered `{ id, done }` or
// `{ id, refused: true }`. The first line of stdin says what to open:
//
//   { token, entry, picture, glance }
//
// `token` is the portal's from last time, `entry` the desktop entry the portal
// is to know the app by, either of them null; `picture` and `glance` are the
// longest sides of the two copies made of the screen. Then:
//
//   pointer                      where it is on the monitor, `{ x, y }`, or null when it cannot be told
//   move { x, y }                on the monitor, in its logical pixels
//   shift { x, y }               by that much, from wherever it is
//   button { button, down }      a Linux button code
//   wheel { axis, steps }        axis 0 down, 1 right
//   key { code, down }           a Linux key code
//   strike { strokes }           each key of them pressed and let go, by its `code`, with the
//                                keys `around` it held meanwhile
//   paste { text, stroke }       through the clipboard; `stroke` is Ctrl+V. Done with false
//                                when no app took it, and with nothing pressed when not all
//                                the clipboard holds could be given back
//   giveBack                     what the clipboard held before the paste
//   layout                       what each key writes, as `Layout` in typing.ts
//   capsOff { code }             Caps Lock, whose key that is, out of the way until `letGo`
//   letGo                        everything held. A paste that has not pressed its keys
//                                when this or `giveBack` comes does not any more
//   watch { pixels }             a `glance` line for each new frame, until `rest`
//   rest
//   picture                      the newest frame as a JPEG, in base64
//   patch { x, y, width, height }  that part of the last picture, and as it is now
//
//   { token }                    the portal's for next time, as soon as it gave one
//   { opened: { monitor, apart, follows } }
//                                `apart`: the pointer is left out of the pictures, and `pointer`
//                                may tell where it is; `follows`: the window under it has the keys
//   { notOpened: "declined" | "unavailable" }
//   { glance, age }              gray bytes in base64, or null; `age` since it was captured, in ms
//   { activity: { at, ours } }   when the system last had any input, and when the last was
//                                played here, in ms on one clock
//   { lost: true }               the session is over
//
// The end of stdin, which the app's end is too, lets go of everything and
// ends the session. Started with the argument `check`, it only says whether
// all it needs is here, `{ here }`, and nothing is shown.
//
// Verified on GNOME 50.1 (Mutter 50.1, portal 1.21.1, GStreamer 1.28.2):
//
// - The portal's own calls for input, Notify*, do not do. It refuses a point
//   past the monitor's logical size, and Mutter takes the point in the frame's
//   pixels: on a monitor of scale 2, three quarters of it cannot be reached.
//   It also takes calls in threads of its own, so that a key's release may be
//   played before its press. And a keysym's Shift or AltGr, which Mutter holds
//   by itself, stays down for the person if the session ends right then.
// - The socket (EI, https://libinput.pages.freedesktop.org/libei) has none of
//   it: logical pixels of the whole desktop, everything in order, and all that
//   is down let go when it closes. It has no library for JavaScript, but its
//   messages are few and plain.
// - The pointer's place comes only with a frame, as PipeWire's source gives it
//   from 1.6 on, in the frame's pixels. A move alone makes a frame with nothing
//   in it, which the source drops: the place is right only when a frame was
//   captured since the last input.
// - A session opened again by its token, whose monitor is gone, starts with no
//   stream and no question.
// - A callback from GStreamer's own threads never reaches JavaScript, so
//   frames are polled for, and only while a picture is awaited.
// - A frame is one of the few buffers the compositor draws into, and is given
//   back only once JavaScript's garbage is collected: uncollected, the stream
//   stops after about six.
// - The shell's clipboard manager reads any new text once by itself, right
//   away, which is not the paste. It gives that text back to a clipboard left
//   empty, so what was pasted stays on one that held nothing.
// - GdkPixbuf writes a JPEG in a sandboxed process of its own, in 90 ms, so
//   GStreamer's `jpegenc` does.

/** The program, for `gjs -c`. */
export const GNOME_PROGRAM = String.raw`
imports.gi.versions.Gdk = '4.0';
imports.gi.versions.Gtk = '4.0';
imports.gi.versions.Gst = '1.0';
const { Gio, GLib, Gst } = imports.gi;
const System = imports.system;

const PORTAL = 'org.freedesktop.portal.Desktop';
const DESKTOP = '/org/freedesktop/portal/desktop';
const REMOTE = 'org.freedesktop.portal.RemoteDesktop';
const CAST = 'org.freedesktop.portal.ScreenCast';
const CLIPBOARD = 'org.freedesktop.portal.Clipboard';
const DISPLAYS = 'org.gnome.Mutter.DisplayConfig';
const IDLE = 'org.gnome.Mutter.IdleMonitor';
const IDLE_CORE = '/org/gnome/Mutter/IdleMonitor/Core';
const KEYBOARD_AND_POINTER = 3;
const ONE_MONITOR = 1;
const CURSOR_IN_PICTURES = 2;
const CURSOR_APART = 4;
const UNTIL_REVOKED = 2;

const FRAME_EVERY_MS = 4;
const ACTIVITY_EVERY_MS = 100;
const FIRST_FRAME_WITHIN_MS = 5000;
const TEXT_TYPES = ['text/plain;charset=utf-8', 'UTF8_STRING', 'text/plain', 'STRING', 'TEXT'];
const KEPT_CLIPBOARD_BYTES = 32 * 1024 * 1024;
// What X11's apps offer among their types that is no content of theirs.
const NO_CONTENT = ['TARGETS', 'MULTIPLE', 'TIMESTAMP', 'SAVE_TARGETS', 'DELETE'];
const MANAGER_READS_WITHIN_MS = 500;
const PASTE_READ_WITHIN_MS = 3000;
const INPUT_WITHIN_MS = 2000;

// GLib moved its Unix streams to a namespace of their own in 2.80.
const [UnixInput, UnixOutput] = (() => {
  try {
    const { GioUnix } = imports.gi;
    return [GioUnix.InputStream, GioUnix.OutputStream];
  } catch {
    return [Gio.UnixInputStream, Gio.UnixOutputStream];
  }
})();

const variant = (type, value) => new GLib.Variant(type, value);
const now = () => GLib.get_monotonic_time() / 1000;
const rest = (ms) => new Promise((resolve) => {
  GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
  });
});

const stdout = new UnixOutput({ fd: 1, close_fd: false });
const say = (said) => stdout.write_all(new TextEncoder().encode(JSON.stringify(said) + '\n'), null);

const loop = new GLib.MainLoop(null, false);
const bus = Gio.DBus.session;
const call = (name, path, iface, method, args, within = 5000) => new Promise((resolve, reject) => {
  bus.call(name, path, iface, method, args, null, Gio.DBusCallFlags.NONE, within, null, (_, result) => {
    try {
      resolve(bus.call_finish(result));
    } catch (error) {
      reject(error);
    }
  });
});
const portal = (iface, method, args) => call(PORTAL, DESKTOP, iface, method, args);
/** A call of the portal's that answers with a file descriptor, which is the caller's to close. */
const portalFile = (iface, method, args) => new Promise((resolve, reject) => {
  bus.call_with_unix_fd_list(PORTAL, DESKTOP, iface, method, args, null, Gio.DBusCallFlags.NONE, 2000, null, null, (_, result) => {
    try {
      const [answer, files] = bus.call_with_unix_fd_list_finish(result);
      resolve(files.steal_fds()[answer.deepUnpack()[0]]);
    } catch (error) {
      reject(error);
    }
  });
});

/**
 * The compositor's socket for input, by its file descriptor, which becomes
 * this one's. What is played is done once the compositor took all of it.
 */
const openInput = (fd, closed) => {
  const reader = new UnixInput({ fd, close_fd: true });
  const writer = new UnixOutput({ fd, close_fd: false });
  const field = (length, method, value) => {
    const bytes = new Uint8Array(length);
    new DataView(bytes.buffer)[method](0, value, true);
    return bytes;
  };
  const u32 = (value) => field(4, 'setUint32', value);
  const i32 = (value) => field(4, 'setInt32', value);
  const f32 = (value) => field(4, 'setFloat32', value);
  const u64 = (value) => field(8, 'setBigUint64', value);
  const text = (value) => {
    const written = new TextEncoder().encode(value + '\0');
    const bytes = new Uint8Array(4 + Math.ceil(written.length / 4) * 4);
    bytes.set(u32(written.length));
    bytes.set(written, 4);
    return bytes;
  };
  const message = (object, request, ...fields) => {
    const length = 16 + fields.reduce((sum, bytes) => sum + bytes.length, 0);
    return [u64(object), u32(length), u32(request), ...fields];
  };
  const send = (...messages) => {
    const parts = messages.flat();
    const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
      bytes.set(part, at);
      at += part.length;
    }
    writer.write_all(bytes, null);
  };

  const HANDSHAKE = 0n;
  const SENDER = 2;
  const SPOKEN = ['ei_connection', 'ei_callback', 'ei_pingpong', 'ei_seat', 'ei_device', 'ei_pointer', 'ei_pointer_absolute', 'ei_scroll', 'ei_button', 'ei_keyboard'];
  const USED = SPOKEN.slice(5);
  /** What each object is, by its number. */
  const kinds = new Map([[HANDSHAKE, 'handshake']]);
  /** Each device: the objects of its interfaces, and whether it takes events now. */
  const devices = new Map();
  const callbacks = new Map();
  let connection = null;
  let serial = 0;
  let made = 0n;
  let sequence = 0;
  let capabilities = 0n;
  let changed = () => {};
  let gone = false;
  const end = () => {
    if (gone) return;
    gone = true;
    closed();
  };

  /** What each event does, by what its object is and its number, reading its fields in order. */
  const events = {
    'handshake 0': () => send(
      message(HANDSHAKE, 0, u32(1)),
      message(HANDSHAKE, 2, u32(SENDER)),
      message(HANDSHAKE, 3, text('J3 Bots')),
      ...SPOKEN.map((name) => message(HANDSHAKE, 4, text(name), u32(1))),
      message(HANDSHAKE, 1),
    ),
    'handshake 2': (read) => {
      serial = read.u32();
      connection = read.u64();
      kinds.set(connection, 'connection');
    },
    'connection 0': end,
    'connection 1': (read) => kinds.set(read.u64(), 'seat'),
    'connection 3': (read) => send(message(read.u64(), 0, u64(0n))),
    'callback 0': (_, object) => {
      kinds.delete(object);
      callbacks.get(object)?.();
      callbacks.delete(object);
    },
    'seat 2': (read) => {
      const mask = read.u64();
      if (USED.includes(read.text())) capabilities |= mask;
    },
    'seat 3': (_, object) => send(message(object, 1, u64(capabilities))),
    'seat 4': (read) => {
      const device = read.u64();
      kinds.set(device, 'device');
      devices.set(device, { interfaces: new Map(), takes: false });
    },
    'device 0': (read, object) => {
      serial = read.u32();
      kinds.delete(object);
      devices.delete(object);
    },
    'device 5': (read, object) => {
      const its = read.u64();
      devices.get(object).interfaces.set(read.text(), its);
    },
    'device 7': (read, object) => {
      serial = read.u32();
      sequence += 1;
      send(message(object, 1, u32(serial), u32(sequence)));
      devices.get(object).takes = true;
      changed();
    },
    'device 8': (read, object) => {
      serial = read.u32();
      devices.get(object).takes = false;
    },
  };
  const hear = (view) => {
    let at = 16;
    const read = {
      u32: () => view.getUint32((at += 4) - 4, true),
      u64: () => view.getBigUint64((at += 8) - 8, true),
      text: () => {
        const length = read.u32();
        const bytes = new Uint8Array(view.buffer, view.byteOffset + at, Math.max(0, length - 1));
        at += Math.ceil(length / 4) * 4;
        return new TextDecoder().decode(bytes);
      },
    };
    const object = view.getBigUint64(0, true);
    events[kinds.get(object) + ' ' + view.getUint32(12, true)]?.(read, object);
  };
  let pending = new Uint8Array(0);
  // The keymap's file comes along with a message and is dropped by the read: GTK has the same one.
  const listen = () => reader.read_bytes_async(65536, GLib.PRIORITY_DEFAULT, null, (_, result) => {
    try {
      const came = reader.read_bytes_finish(result).toArray();
      if (came.length === 0) return end();
      const all = new Uint8Array(pending.length + came.length);
      all.set(pending);
      all.set(came, pending.length);
      let at = 0;
      while (all.length - at >= 16) {
        const length = new DataView(all.buffer, at).getUint32(8, true);
        if (length < 16 || all.length - at < length) break;
        hear(new DataView(all.buffer, at, length));
        at += length;
      }
      pending = all.slice(at);
      listen();
    } catch {
      end();
    }
  });
  listen();

  /** The device with an interface, waited for: another keymap makes the keyboard anew. */
  const deviceWith = async (name) => {
    const late = now() + INPUT_WITHIN_MS;
    while (!gone) {
      const found = [...devices].find(([, { interfaces, takes }]) => takes && interfaces.has(name));
      if (found !== undefined) return { device: found[0], object: found[1].interfaces.get(name) };
      if (now() > late) break;
      await Promise.race([new Promise((resolve) => { changed = resolve; }), rest(100)]);
    }
    throw new Error('No input');
  };
  /** Sends events to the device that has an interface: each is the fields of the request that plays it. */
  const play = async (name, sent) => {
    const { device, object } = await deviceWith(name);
    made += 1n;
    const callback = made;
    kinds.set(callback, 'callback');
    const taken = new Promise((resolve) => callbacks.set(callback, resolve));
    send(
      ...sent.flatMap((fields) => [
        message(object, 1 + (name === 'ei_scroll' ? 1 : 0), ...fields),
        message(device, 3, u32(serial), u64(BigInt(GLib.get_monotonic_time()))),
      ]),
      message(connection, 0, u64(callback), u32(1)),
    );
    await taken;
  };
  return {
    ready: async () => {
      for (const name of USED) await deviceWith(name);
    },
    move: (x, y) => play('ei_pointer_absolute', [[f32(x), f32(y)]]),
    shift: (x, y) => play('ei_pointer', [[f32(x), f32(y)]]),
    button: (button, down) => play('ei_button', [[u32(button), u32(down ? 1 : 0)]]),
    /** In the wheel's own steps, of which a click is 120. */
    wheel: (x, y) => play('ei_scroll', [[i32(x * 120), i32(y * 120)]]),
    /** One after another: a code, and whether it goes down. */
    keys: (keys) => play('ei_keyboard', keys.map(([code, down]) => [u32(code), u32(down ? 1 : 0)])),
  };
};

/** All the portal says of one of its interfaces. */
const properties = async (iface) => {
  const [found] = (await call(PORTAL, DESKTOP, 'org.freedesktop.DBus.Properties', 'GetAll', variant('(s)', [iface]))).recursiveUnpack();
  return found;
};

/** What reads the pointer's place from a frame, or null where it has to be in the pictures. */
const pointerReader = async () => {
  const [major, minor] = Gst.ElementFactory.find('pipewiresrc').get_plugin().get_version().split('.').map(Number);
  if (major < 1 || (major === 1 && minor < 6)) return null;
  if (((await properties(CAST)).AvailableCursorModes & CURSOR_APART) === 0) return null;
  try {
    imports.gi.versions.GstVideo = '1.0';
    const { GstVideo } = imports.gi;
    return (buffer) => GstVideo.buffer_get_video_region_of_interest_meta_id(buffer, 0);
  } catch {
    return null;
  }
};

const check = async () => {
  Gst.init(null);
  const elements = ['pipewiresrc', 'appsrc', 'appsink', 'videoscale', 'videoconvert', 'jpegenc'];
  if (elements.some((element) => Gst.ElementFactory.find(element) === null)) return false;
  const remote = await properties(REMOTE);
  const cast = await properties(CAST);
  // Version 2 is the first to remember what the person allowed.
  return remote.version >= 2
    && (remote.AvailableDeviceTypes & KEYBOARD_AND_POINTER) === KEYBOARD_AND_POINTER
    && (cast.AvailableSourceTypes & ONE_MONITOR) !== 0
    && (cast.AvailableCursorModes & CURSOR_IN_PICTURES) !== 0;
};

const run = async (wanted, asks) => {
  Gst.init(null);
  const pointerIn = await pointerReader();
  let session = null;
  let over = false;
  const lost = () => {
    if (over) return;
    over = true;
    say({ lost: true });
    loop.quit();
  };

  // The session.

  if (wanted.entry !== null) {
    // Older portals tell the app by how it was started, and have no such call.
    await portal('org.freedesktop.host.portal.Registry', 'Register', variant('(sa{sv})', [wanted.entry, {}])).catch(() => {});
  }
  let requests = 0;
  /** A call the portal answers later, once the person did when it asks them. */
  const request = async (iface, method, args) => {
    requests += 1;
    const handle = 'j3bots' + requests;
    const path = DESKTOP + '/request/' + bus.get_unique_name().slice(1).replaceAll('.', '_') + '/' + handle;
    let subscription = 0;
    const answered = new Promise((resolve) => {
      subscription = bus.signal_subscribe(PORTAL, 'org.freedesktop.portal.Request', 'Response', path, null, Gio.DBusSignalFlags.NONE, (...signal) => resolve(signal[5].deepUnpack()));
    });
    try {
      await portal(iface, method, args(variant('s', handle)));
      const [response, results] = await answered;
      return { response, results };
    } finally {
      bus.signal_unsubscribe(subscription);
    }
  };
  const asked = async (iface, method, args) => {
    const { response, results } = await request(iface, method, args);
    if (response !== 0) throw new Error(method + ' was refused');
    return results;
  };

  bus.signal_subscribe(PORTAL, 'org.freedesktop.portal.Session', 'Closed', null, null, Gio.DBusSignalFlags.NONE, (...signal) => {
    if (signal[2] === session) lost();
  });
  const closeSession = () => call(PORTAL, session, 'org.freedesktop.portal.Session', 'Close', null);
  /** Opens the session as it was left, or anew, once the person answered: what they allowed. */
  const start = async (token) => {
    const created = await asked(REMOTE, 'CreateSession', (handle_token) =>
      variant('(a{sv})', [{ handle_token, session_handle_token: variant('s', 'j3bots' + requests) }]));
    session = created.session_handle.deepUnpack();
    await asked(REMOTE, 'SelectDevices', (handle_token) => variant('(oa{sv})', [session, {
      handle_token,
      types: variant('u', KEYBOARD_AND_POINTER),
      persist_mode: variant('u', UNTIL_REVOKED),
      ...(token === null ? {} : { restore_token: variant('s', token) }),
    }]));
    await asked(CAST, 'SelectSources', (handle_token) => variant('(oa{sv})', [session, {
      handle_token,
      types: variant('u', ONE_MONITOR),
      multiple: variant('b', false),
      cursor_mode: variant('u', pointerIn === null ? CURSOR_IN_PICTURES : CURSOR_APART),
    }]));
    await portal(CLIPBOARD, 'RequestClipboard', variant('(oa{sv})', [session, {}])).catch(() => {});
    const { response, results } = await request(REMOTE, 'Start', (handle_token) =>
      variant('(osa{sv})', [session, '', { handle_token }]));
    return { response, ...Object.fromEntries(Object.entries(results).map(([key, value]) => [key, value.recursiveUnpack()])) };
  };

  // The clipboard, for what no key of the layout writes. The person may leave it out.
  let owned = false;
  /** What another app has on the clipboard, by the types it offers. */
  let theirs = [];
  /** What this session offers in its place, by type. */
  let offered = new Map();
  /** How many times what is offered was asked for. */
  let transfers = 0;
  /** When the paste's keys were pressed, and when what was asked for since was last given. */
  let pastedAt = Infinity;
  let takenAt = null;
  bus.signal_subscribe(PORTAL, CLIPBOARD, 'SelectionOwnerChanged', DESKTOP, null, Gio.DBusSignalFlags.NONE, (...signal) => {
    const [of, about] = signal[5].recursiveUnpack();
    if (of !== session) return;
    owned = about.session_is_owner === true;
    if (!owned) theirs = about.mime_types ?? [];
  });
  bus.signal_subscribe(PORTAL, CLIPBOARD, 'SelectionTransfer', DESKTOP, null, Gio.DBusSignalFlags.NONE, async (...signal) => {
    const [of, type, serial] = signal[5].deepUnpack();
    if (of !== session) return;
    const content = offered.get(type);
    const byPaste = now() >= pastedAt;
    transfers += 1;
    let given = false;
    try {
      const stream = new UnixOutput({ fd: await portalFile(CLIPBOARD, 'SelectionWrite', variant('(ou)', [session, serial])), close_fd: true });
      if (content !== undefined) {
        given = await new Promise((resolve) => {
          stream.write_all_async(content, GLib.PRIORITY_DEFAULT, null, (_, result) => {
            try {
              resolve(stream.write_all_finish(result)[0]);
            } catch {
              resolve(false);
            }
          });
        });
      }
      stream.close(null);
    } catch {}
    await portal(CLIPBOARD, 'SelectionWriteDone', variant('(oub)', [session, serial, given])).catch(() => {});
    if (given && byPaste) takenAt = now();
  });

  let said = await start(wanted.token);
  if (wanted.token !== null && said.response === 0 && (said.streams ?? []).length === 0) {
    // The monitor they shared is not there any more: they are asked for another.
    const gone = closeSession();
    session = null;
    await gone;
    said = await start(null);
  }
  if (over) return;
  if (said.response === 1 || (said.response === 0 && (said.devices & KEYBOARD_AND_POINTER) !== KEYBOARD_AND_POINTER)) {
    say({ notOpened: 'declined' });
    return loop.quit();
  }
  if (said.response !== 0) throw new Error('Start failed');
  // It opens the next session, and the one that opened this no longer does.
  if (typeof said.restore_token === 'string') say({ token: said.restore_token });
  const [[stream, { position, size }]] = said.streams;
  const pastes = said.clipboard_enabled === true;

  // The pictures.

  const remote = await portalFile(CAST, 'OpenPipeWireRemote', variant('(oa{sv})', [session, {}]));
  const pipeline = Gst.parse_launch('pipewiresrc fd=' + remote + ' path=' + stream + ' ! video/x-raw ! appsink name=frames sync=false max-buffers=1 drop=true');
  const frames = pipeline.get_by_name('frames');
  const messages = pipeline.get_bus();
  messages.add_signal_watch();
  messages.connect('message::error', lost);
  messages.connect('message::eos', lost);
  pipeline.set_state(Gst.State.PLAYING);

  let newest = null;
  let taken = 0;
  /** Takes the frame that came since, if one did. */
  const take = () => {
    const sample = frames.emit('try-pull-sample', 0);
    if (sample === null) return false;
    newest = sample;
    taken += 1;
    if (taken % 2 === 0) System.gc();
    return true;
  };
  const opening = now();
  while (!take()) {
    if (over) return;
    if (now() - opening > FIRST_FRAME_WITHIN_MS) throw new Error('No frame came');
    await rest(FRAME_EVERY_MS);
  }
  const sizeOf = (sample) => {
    const shape = sample.get_caps().get_structure(0);
    return { width: shape.get_int('width')[1], height: shape.get_int('height')[1] };
  };
  const whole = sizeOf(newest);
  const within = (side) => {
    const scale = Math.min(1, side / Math.max(whole.width, whole.height));
    return {
      width: Math.max(1, Math.round(whole.width * scale)),
      height: Math.max(1, Math.round(whole.height * scale)),
    };
  };
  /** Makes one copy of a frame at a time, in a pipeline of its own. */
  const converter = ({ width, height }, format, then) => {
    const made = Gst.parse_launch('appsrc name=in format=time ! videoscale add-borders=false n-threads=4 ! videoconvert n-threads=4 ! video/x-raw,format='
      + format + ',width=' + width + ',height=' + height + ',pixel-aspect-ratio=1/1 ' + then + ' ! appsink name=out sync=false');
    const input = made.get_by_name('in');
    const output = made.get_by_name('out');
    made.set_state(Gst.State.PLAYING);
    return (sample) => {
      input.emit('push-sample', sample);
      const buffer = output.emit('try-pull-sample', 2 * Gst.SECOND).get_buffer();
      return buffer.extract_dup(0, buffer.get_size());
    };
  };
  const gray = (copy) => {
    const convert = converter(copy, 'GRAY8', '');
    // GStreamer rounds each row up to four bytes.
    const stride = Math.ceil(copy.width / 4) * 4;
    return (sample) => {
      const bytes = convert(sample);
      if (stride === copy.width) return bytes;
      const rows = new Uint8Array(copy.width * copy.height);
      for (let row = 0; row < copy.height; row++) {
        rows.set(bytes.subarray(row * stride, row * stride + copy.width), row * copy.width);
      }
      return rows;
    };
  };
  const pictureSize = within(wanted.picture);
  const toGlance = gray(within(wanted.glance));
  const toGray = gray(pictureSize);
  // The colors a JPEG's readers expect: the BT.601 matrix, over the full range.
  const toJpeg = converter(pictureSize, 'I420,colorimetry=1:4:0:0', '! jpegenc quality=80');
  const base64 = (bytes) => GLib.base64_encode(bytes);

  let watching = null;
  /** The last picture given: its frame, until its gray is made of it. */
  let last = null;
  const lastGray = () => {
    if (last.frame !== null) last = { frame: null, gray: toGray(last.frame) };
    return last.gray;
  };
  /** How long ago the newest frame was captured, in ms. */
  const sinceCaptured = () => {
    const captured = pipeline.get_base_time() + newest.get_buffer().pts;
    return (pipeline.get_clock().get_time() - captured) / 1e6;
  };
  const age = () => Math.min(100, Math.max(0, sinceCaptured()));
  const frameCame = () => {
    const { width, height } = sizeOf(newest);
    // Another resolution: every point and size said so far is of the one before.
    if (width !== whole.width || height !== whole.height) lost();
  };
  const eyes = {
    watch: ({ pixels }) => {
      eyes.rest();
      if (take()) frameCame();
      watching = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FRAME_EVERY_MS, () => {
        if (!take()) return GLib.SOURCE_CONTINUE;
        frameCame();
        if (!over) say({ age: age(), glance: pixels ? base64(toGlance(newest)) : null });
        return GLib.SOURCE_CONTINUE;
      });
      return pixels ? base64(toGlance(newest)) : null;
    },
    rest: () => {
      if (watching !== null) GLib.source_remove(watching);
      watching = null;
    },
    picture: () => {
      last = { frame: newest, gray: null };
      // Only a later ask needs it: the picture does not wait for it.
      GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        lastGray();
        return GLib.SOURCE_REMOVE;
      });
      return { ...pictureSize, jpeg: base64(toJpeg(newest)) };
    },
    patch: ({ x, y, width, height }) => {
      if (last === null) return null;
      if (take()) frameCame();
      const part = (gray) => {
        const cut = new Uint8Array(width * height);
        for (let row = 0; row < height; row++) {
          const from = (y + row) * pictureSize.width + x;
          cut.set(gray.subarray(from, from + width), row * width);
        }
        return base64(cut);
      };
      return { before: part(lastGray()), now: part(toGray(newest)) };
    },
  };

  // The mouse and the keyboard.

  const { Gdk, Gtk } = imports.gi;
  // Only the compositor says what the keys write, and only to a client of its own.
  if (!Gtk.init_check()) throw new Error('No Wayland display');
  const display = Gdk.Display.get_default();
  const sources = new Gio.Settings({ schema_id: 'org.gnome.desktop.input-sources' });

  const input = openInput(await portalFile(REMOTE, 'ConnectToEIS', variant('(oa{sv})', [session, {}])), lost);
  await input.ready();
  /** When the last input played here was handed over. */
  let ours = 0;
  const play = async (played) => {
    ours = now();
    await played;
    ours = now();
  };
  /** The keys and buttons down. Kept before they are pressed, so nothing down is ever missing. */
  const heldKeys = new Set();
  const heldButtons = new Set();
  const press = async (keys) => {
    for (const [code, down] of keys) if (down) heldKeys.add(code);
    await play(input.keys(keys));
    for (const [code, down] of keys) if (!down) heldKeys.delete(code);
  };
  const pressButton = async (button, down) => {
    if (down) heldButtons.add(button);
    await play(input.button(button, down));
    if (!down) heldButtons.delete(button);
  };
  /** A key pressed and let go, with those around it held. */
  const stroke = ({ code, around }) => [
    ...around.map((held) => [held, true]),
    [code, true],
    [code, false],
    ...around.toReversed().map((held) => [held, false]),
  ];

  /** Whether Caps Lock is on, by the light of any keyboard: Wayland says it only to the app with the keys. */
  const capsLocked = () => {
    const lights = '/sys/class/leds';
    try {
      const found = Gio.File.new_for_path(lights).enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
      for (let light = found.next_file(null); light !== null; light = found.next_file(null)) {
        if (!light.get_name().endsWith('::capslock')) continue;
        const [, content] = GLib.file_get_contents(lights + '/' + light.get_name() + '/brightness');
        if (new TextDecoder().decode(content).trim() !== '0') return true;
      }
    } catch {}
    return false;
  };
  /** Caps Lock's key, while this turned it off. */
  let capsTapped = null;
  let capsBackAt = 0;

  const readAll = (fd) => new Promise((resolve, reject) => {
    const from = new UnixInput({ fd, close_fd: true });
    const into = Gio.MemoryOutputStream.new_resizable();
    const cancel = new Gio.Cancellable();
    const late = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
      cancel.cancel();
      return GLib.SOURCE_REMOVE;
    });
    into.splice_async(from, Gio.OutputStreamSpliceFlags.CLOSE_SOURCE | Gio.OutputStreamSpliceFlags.CLOSE_TARGET, GLib.PRIORITY_DEFAULT, cancel, (_, result) => {
      if (!cancel.is_cancelled()) GLib.source_remove(late);
      try {
        into.splice_finish(result);
        resolve(into.steal_as_bytes().toArray());
      } catch (error) {
        reject(error);
      }
    });
  });
  const offer = (contents) => {
    offered = contents;
    return portal(CLIPBOARD, 'SetSelection', variant('(oa{sv})', [session, { mime_types: variant('as', [...contents.keys()]) }]));
  };
  let interrupted = false;
  /** What the clipboard holds, by type, to put it back; null when it could not be. */
  const clipboard = async () => {
    if (owned) return offered;
    const kept = new Map();
    let bytes = 0;
    for (const type of theirs) {
      if (NO_CONTENT.includes(type)) continue;
      if (interrupted) return null;
      try {
        const content = await readAll(await portalFile(CLIPBOARD, 'SelectionRead', variant('(os)', [session, type])));
        bytes += content.length;
        kept.set(type, content);
      } catch {
        return null;
      }
      if (bytes > KEPT_CLIPBOARD_BYTES) return null;
    }
    return kept.size === 0 && theirs.length > 0 ? null : kept;
  };
  /** What the clipboard held before a paste. */
  let replaced = null;
  const paste = async ({ text, stroke: controlV }) => {
    if (!pastes) return false;
    const kept = await clipboard();
    if (interrupted || kept === null) return false;
    replaced = kept;
    const written = new TextEncoder().encode(text);
    transfers = 0;
    pastedAt = Infinity;
    takenAt = null;
    const offeredAt = now();
    await offer(new Map(TEXT_TYPES.map((type) => [type, written])));
    // The clipboard manager reads it first, and X11's apps have to hear of it.
    await rest(40);
    while (transfers === 0 && now() - offeredAt < MANAGER_READS_WITHIN_MS) await rest(5);
    if (interrupted) return false;
    pastedAt = now();
    await press(stroke(controlV));
    // An app may read it more than once, in types it likes better. Stopped or
    // not, it stays until then: one that is behind would get what the person
    // had copied in its place.
    while (takenAt === null ? now() - pastedAt < PASTE_READ_WITHIN_MS : now() - takenAt < 60) await rest(5);
    return takenAt !== null;
  };
  const giveBack = async () => {
    interrupted = false;
    const kept = replaced;
    replaced = null;
    // Not when the person, or an app, put something else there meanwhile.
    if (kept !== null && owned) await offer(kept);
  };

  /**
   * What each key writes, and the groups of the keymap the layout in use may
   * be: the shell writes the last one the person chose first in mru-sources,
   * and puts the layouts in the keymap three at a time. A layout per window,
   * or an input method among them, leaves more than one.
   */
  const layout = () => {
    const all = sources.get_value('sources').deepUnpack();
    const places = sources.get_value('mru-sources').deepUnpack()
      .map(([kind, name]) => all.findIndex((source) => source[0] === kind && source[1] === name));
    const used = places.find((place) => place !== -1) ?? 0;
    const known = all.length < 2 || (!sources.get_boolean('per-window') && all.every(([kind]) => kind === 'xkb'));
    const keys = [];
    // X11's apps, under Xwayland, hear no key past 255.
    for (let code = 8; code < 256; code++) {
      const [found, at, syms] = display.map_keycode(code);
      if (found) at.forEach(({ group, level }, index) => keys.push([code - 8, group, level, syms[index]]));
    }
    return {
      keys,
      groups: known ? [used % 3] : [0, 1, 2].slice(0, all.length),
      composes: all[used]?.[0] === 'ibus',
    };
  };

  const hands = {
    pointer: async () => {
      if (pointerIn === null) return null;
      const lastInput = (await lastActivity()).to;
      if (take()) frameCame();
      if (now() - sinceCaptured() < lastInput) return null;
      const at = pointerIn(newest.get_buffer());
      return at === null ? null : { x: at.x * size[0] / whole.width, y: at.y * size[1] / whole.height };
    },
    shift: ({ x, y }) => play(input.shift(x, y)),
    move: ({ x, y }) => play(input.move(position[0] + x, position[1] + y)),
    button: ({ button, down }) => pressButton(button, down),
    wheel: ({ axis, steps }) => play(input.wheel(axis === 1 ? steps : 0, axis === 0 ? steps : 0)),
    key: ({ code, down }) => press([[code, down]]),
    strike: ({ strokes }) => press(strokes.flatMap(stroke)),
    paste,
    giveBack,
    layout,
    capsOff: async ({ code }) => {
      // The light takes a moment to come back on.
      if (!capsLocked() && now() - capsBackAt > 300) return;
      capsTapped = code;
      await press(stroke({ code, around: [] }));
    },
    letGo: async () => {
      interrupted = false;
      for (const button of heldButtons) await pressButton(button, false);
      if (heldKeys.size > 0) await press([...heldKeys].toReversed().map((code) => [code, false]));
      if (capsTapped === null) return;
      const code = capsTapped;
      capsTapped = null;
      capsBackAt = now();
      await press(stroke({ code, around: [] }));
    },
  };

  // What ends or changes meanwhile.

  /** The logical monitor at the stream's place, and the modes its outputs are in. */
  const shape = async () => {
    const [, monitors, logical] = (await call(DISPLAYS, '/org/gnome/Mutter/DisplayConfig', DISPLAYS, 'GetCurrentState', null)).recursiveUnpack();
    const mine = logical.find(([x, y]) => x === position[0] && y === position[1]);
    if (mine === undefined) return null;
    const [x, y, scale, transform, , outputs] = mine;
    const modes = outputs.map(([connector]) =>
      monitors.find(([[name]]) => name === connector)?.[1].find((mode) => mode[6]['is-current'] === true)?.[0]);
    return JSON.stringify([x, y, scale, transform, outputs, modes]);
  };
  const before = await shape();
  bus.signal_subscribe(DISPLAYS, DISPLAYS, 'MonitorsChanged', '/org/gnome/Mutter/DisplayConfig', null, Gio.DBusSignalFlags.NONE, () => {
    shape().then((changed) => {
      if (changed !== before) lost();
    }, lost);
  });

  const idleMonitor = (method, args) => call(IDLE, IDLE_CORE, IDLE, method, args);
  /** When the system last had any input: at the earliest, and at the latest, it can have been. */
  const lastActivity = async () => {
    const from = now();
    const [idle] = (await idleMonitor('GetIdletime', null)).deepUnpack();
    return { from: from - Number(idle) - 1, to: now() - Number(idle) };
  };
  let fired = new Set();
  let onFired = () => {};
  bus.signal_subscribe(IDLE, IDLE, 'WatchFired', IDLE_CORE, null, Gio.DBusSignalFlags.NONE, (...signal) => {
    fired.add(signal[5].deepUnpack()[0]);
    onFired();
  });
  /** Tells of each activity, at most every ACTIVITY_EVERY_MS: a still computer is asked nothing. */
  const watchActivity = async (since) => {
    let last = since;
    while (!over) {
      const [watch] = (await idleMonitor('AddUserActiveWatch', null)).deepUnpack();
      let found = await lastActivity();
      // Another one only when it cannot be the same, read slower.
      while (found.from <= last.to && !fired.has(watch)) {
        await new Promise((resolve) => { onFired = resolve; });
        found = await lastActivity();
      }
      if (!fired.has(watch)) await idleMonitor('RemoveWatch', variant('(u)', [watch]));
      fired = new Set();
      if (found.from > last.to) {
        last = found;
        say({ activity: { at: found.from, ours } });
      }
      await rest(ACTIVITY_EVERY_MS);
    }
  };
  const openedAt = await lastActivity();

  if (over) return;
  say({
    opened: {
      monitor: { x: position[0], y: position[1], width: size[0], height: size[1] },
      apart: pointerIn !== null,
      follows: new Gio.Settings({ schema_id: 'org.gnome.desktop.wm.preferences' }).get_string('focus-mode') !== 'click',
    },
  });
  // Without it, the person's input goes unnoticed, and nothing else changes.
  watchActivity(openedAt).catch(() => {});

  let queue = Promise.resolve();
  const answer = async (ask, act) => {
    try {
      say({ id: ask.id, done: (await act(ask)) ?? null });
    } catch {
      say({ id: ask.id, refused: true });
    }
  };
  for (let line = await asks(); line !== null; line = await asks()) {
    const ask = JSON.parse(line);
    if (ask.do in eyes) {
      await answer(ask, eyes[ask.do]);
      continue;
    }
    if (ask.do === 'letGo' || ask.do === 'giveBack') interrupted = true;
    queue = queue.then(() => answer(ask, hands[ask.do]));
  }
  over = true;
  interrupted = true;
  await queue;
  await hands.letGo();
  await closeSession();
};

const main = async () => {
  if (ARGV[0] === 'check') {
    say({ here: await check().catch(() => false) });
    return;
  }
  const stdin = new Gio.DataInputStream({ base_stream: new UnixInput({ fd: 0, close_fd: false }) });
  const lines = [];
  let ended = false;
  let wake = () => {};
  const read = () => stdin.read_line_async(GLib.PRIORITY_DEFAULT, null, (_, result) => {
    const [line] = stdin.read_line_finish_utf8(result);
    if (line === null) ended = true;
    else lines.push(line);
    wake();
    if (!ended) read();
    // Before the session opened, there is nothing to let go of.
    else if (!serving) loop.quit();
  });
  let serving = false;
  read();
  const next = async () => {
    while (lines.length === 0 && !ended) await new Promise((resolve) => { wake = resolve; });
    return lines.shift() ?? null;
  };
  const wanted = await next();
  if (wanted === null) return;
  await run(JSON.parse(wanted), () => {
    serving = true;
    return next();
  });
};
main().catch(() => {
  try {
    say({ notOpened: 'unavailable' });
  } catch {}
}).finally(() => loop.quit());
loop.run();
// Not by the pipeline's own end, which may wait on a compositor that is gone.
System.exit(0);
`;
