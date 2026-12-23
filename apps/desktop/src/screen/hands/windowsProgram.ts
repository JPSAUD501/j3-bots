// SPDX-License-Identifier: AGPL-3.0-or-later

// The program that is the hands on Windows (decision 0193), run in Windows
// PowerShell, which every supported Windows has. It is C#, compiled as it
// opens, so an act costs no more than the calls it makes.
//
// A command line holds a third of it, so PowerShell is started with
// `HANDS_LOADER`, which reads the program from its stdin first, up to a line
// that is `HANDS_PROGRAM_END`, and then runs it. From there each line of stdin
// is one ask, and each line of stdout one thing said, all in ASCII, so the
// console's code page has no part in it. `open` comes first, and may be long in
// coming: until then the program only waits. `windows.ts` is the other side.
//
//   open
//   do <id> move <x> <y>
//   do <id> click <x> <y> <left|right|middle> <times> <held>
//   do <id> drag <x> <y> <x> <y> <milliseconds>
//   do <id> scroll <x> <y> <up|down|left|right> <steps>
//   do <id> press <held> <virtual key>
//   do <id> sign <held> <character>
//   do <id> type <base64 of the text's UTF-16>
//   do <id> erase <characters> <their units of UTF-16>
//   do <id> back
//   do <id> leave
//   do <id> keeps
//   do <id> holds
//   stop <id>
//   read <id>
//   at <id> <x> <y>
//
//   ready
//   played <id>
//   done <id>
//   yes <id>
//   no <id>
//   stopped <id>
//   refused <id> <password|protected|person|failed>
//   person <moved|used|stirred|escaped>
//   told <id> <base64 of the UTF-16 of lines, or ->
//
// `<held>` is the virtual keys held meanwhile, with commas between, or `-`.
// `played` comes once the system took all of an act, before the pointer goes
// back and the act is `done`. `back` and `leave` end the loan of the pointer
// that an act kept. `keeps` is whether one did, and `holds` whether the person
// holds a button or a key like Shift. One `do` runs at a time. The end of stdin, which the app's end is too, stops it, lets
// go of everything, gives the pointer back and ends the program.
//
// `read` has what can be pressed told, in the app the person is in: `whole`, or
// `cut` where something was not read, and then a line for each thing, of
// `leads` or `acts`, its left, top, width, height and name, with tabs between.
// A newer one ends it. `at` has the names of what is at a point told, and of
// what holds it. Neither waits for an act, nor holds one up.
//
// The pointer is the person's, borrowed for each act (decision 0194), by the
// rules `actWith` in fingers.ts has for the other systems. Meanwhile the
// system's own pointer is out of sight, and a still copy of it stands where
// the person has it, so they see neither the jump nor their pointer gone. The
// system shows it again by itself when the program ends, however it does.

/** The line that ends the program on the loader's stdin. */
export const HANDS_PROGRAM_END = "--- end of program ---";

/**
 * Compiles the program its stdin starts with, and runs it. One line with no
 * double quote, so that it stands on a command line as it is.
 */
export const HANDS_LOADER = [
  "$ErrorActionPreference = 'Stop'",
  "$program = New-Object System.Text.StringBuilder",
  `while (($line = [Console]::In.ReadLine()) -cne '${HANDS_PROGRAM_END}') { if ($null -eq $line) { exit }; [void]$program.AppendLine($line) }`,
  "Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition $program.ToString()",
  "[J3Hands]::Run()",
].join("; ");

/** The program, in the C# 5 that Windows PowerShell compiles. */
export const HANDS_PROGRAM = String.raw`
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Automation;

public static class J3Hands {
  [StructLayout(LayoutKind.Sequential)] struct Point { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct MouseInput { public int X, Y, Data; public uint Flags, Time; public UIntPtr Extra; }
  [StructLayout(LayoutKind.Sequential)] struct KeyInput { public ushort Key, Scan; public uint Flags, Time; public UIntPtr Extra; }
  [StructLayout(LayoutKind.Explicit)] struct EitherInput { [FieldOffset(0)] public MouseInput Mouse; [FieldOffset(0)] public KeyInput Key; }
  [StructLayout(LayoutKind.Sequential)] struct Input { public uint Type; public EitherInput Of; }
  [StructLayout(LayoutKind.Sequential)] struct RawDevice { public ushort Page, Usage; public uint Flags; public IntPtr Window; }
  [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint Size, Time; }
  [StructLayout(LayoutKind.Sequential)] struct Message { public IntPtr Window; public uint Id; public IntPtr W, L; public uint Time; public Point At; public uint Private; }
  [StructLayout(LayoutKind.Sequential)] struct CursorInfo { public int Size, Flags; public IntPtr Cursor; public Point At; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct IconInfo {
    public int Size, IsIcon, X, Y; public IntPtr Mask, Color; public ushort Resource;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Module;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
  }
  [StructLayout(LayoutKind.Sequential)] struct Bitmap { public int Type, Width, Height, Stride; public ushort Planes, Bits; public IntPtr Data; }
  [StructLayout(LayoutKind.Sequential)] struct BitmapHeader { public int Size, Width, Height; public ushort Planes, Bits; public int Compression, Bytes, AcrossPerMeter, DownPerMeter, Used, Important; }
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct KeysOwner { public int Size, Flags; public IntPtr Active, Focus, Capture, MenuOwner, MoveSize, Caret; public int Left, Top, Right, Bottom; }

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, Input[] inputs, int size);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Point at);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] static extern bool SystemParametersInfoW(uint what, uint unused, out int value, uint change);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] static extern int GetDoubleClickTime();
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point at);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint which);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref KeysOwner owner);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder name, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeoutW(IntPtr window, uint message, IntPtr undoable, string text, uint flags, uint milliseconds, out IntPtr answer);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeoutW(IntPtr window, uint message, ref int first, ref int second, uint flags, uint milliseconds, out IntPtr answer);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeoutW(IntPtr window, uint message, IntPtr first, IntPtr second, uint flags, uint milliseconds, out IntPtr answer);
  [DllImport("user32.dll")] static extern IntPtr GetKeyboardLayout(uint thread);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern short VkKeyScanExW(char character, IntPtr layout);
  [DllImport("user32.dll")] static extern uint MapVirtualKeyExW(uint code, uint kind, IntPtr layout);
  [DllImport("user32.dll")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateWindowExW(uint extended, string type, string title, uint style, int x, int y, int width, int height, IntPtr parent, IntPtr menu, IntPtr module, IntPtr data);
  [DllImport("user32.dll", SetLastError = true)] static extern bool RegisterRawInputDevices(RawDevice[] devices, uint count, uint size);
  [DllImport("user32.dll")] static extern uint GetRawInputData(IntPtr input, uint what, IntPtr data, ref uint size, uint header);
  [DllImport("user32.dll")] static extern int GetMessageW(out Message message, IntPtr window, uint first, uint last);
  [DllImport("user32.dll")] static extern IntPtr DispatchMessageW(ref Message message);
  [DllImport("user32.dll")] static extern UIntPtr SetTimer(IntPtr window, UIntPtr id, uint milliseconds, IntPtr call);
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput last);
  [DllImport("user32.dll")] static extern bool GetCursorInfo(ref CursorInfo cursor);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetIconInfoExW(IntPtr icon, ref IconInfo info);
  [DllImport("user32.dll")] static extern IntPtr CopyImage(IntPtr image, uint type, int width, int height, uint flags);
  [DllImport("user32.dll")] static extern bool DestroyCursor(IntPtr cursor);
  [DllImport("user32.dll")] static extern bool DrawIconEx(IntPtr canvas, int x, int y, IntPtr icon, int width, int height, uint step, IntPtr brush, uint flags);
  [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr window, IntPtr screen, ref Point at, ref Point size, IntPtr canvas, ref Point from, uint key, ref uint blend, uint flags);
  [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr window, IntPtr screen, ref Point at, IntPtr size, IntPtr canvas, IntPtr from, uint key, IntPtr blend, uint flags);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
  [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr window, uint affinity);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Point at, uint otherwise);
  [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor, int kind, out uint across, out uint down);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr like);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr canvas);
  [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr canvas, ref BitmapHeader header, uint usage, out IntPtr pixels, IntPtr section, uint offset);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr canvas, IntPtr drawn);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr drawn);
  [DllImport("gdi32.dll", CharSet = CharSet.Unicode)] static extern int GetObjectW(IntPtr drawn, int size, out Bitmap bitmap);
  [DllImport("user32.dll")] static extern IntPtr GetTopWindow(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint which);
  [DllImport("user32.dll")] static extern bool GetWindowDisplayAffinity(IntPtr window, out uint affinity);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr window);
  [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr window, int index);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out Rect value, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);
  [DllImport("dwmapi.dll")] static extern int DwmFlush();
  [DllImport("Magnification.dll")] static extern bool MagInitialize();
  [DllImport("Magnification.dll")] static extern bool MagShowSystemCursor(bool show);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint process);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
  [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr token, int what, IntPtr data, int size, out int needed);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthority(IntPtr sid, uint index);
  [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint milliseconds);

  // The act was stopped by the app.
  sealed class Stopped : Exception { }
  sealed class Refused : Exception {
    public readonly string Reason;
    public Refused(string reason) { Reason = reason; }
  }

  // Everything the hands send carries this, so it is told from what the person
  // does, and from what any other program sends, which counts as the person's.
  const uint Mark = 0x4A334844;

  static readonly BlockingCollection<string[]> asks = new BlockingCollection<string[]>();
  static readonly ManualResetEvent stop = new ManualResetEvent(false);
  static readonly object saying = new object();
  static int level;

  public static void Run() {
    level = LevelOf(GetCurrentProcess());
    // UI Automation takes a moment to load, which the first text typed would wait for.
    LookForPassword().Wait(2000);
    Start(Read);
    // Made ready ahead of a run: until it opens, nothing the person does is heard, and nothing is read.
    if (Console.In.ReadLine() != "open") Process.GetCurrentProcess().Kill();
    // Waits as short as the steps of the pointer's path, for this process.
    timeBeginPeriod(1);
    var listening = new TaskCompletionSource<bool>();
    Start(() => Listen(listening));
    var hands = Start(Work);
    if (!listening.Task.Result) return;
    Say("ready");
    string doing = "";
    string line;
    while ((line = Console.In.ReadLine()) != null) {
      string[] words = line.Split(' ');
      if (words[0] == "do") {
        doing = words[1];
        stop.Reset();
        asks.Add(words);
      } else if (words[0] == "stop" && words[1] == doing) {
        stop.Set();
      } else if (words[0] == "read") {
        newest = words[1];
        reads.Add(words[1]);
      } else if (words[0] == "at") {
        Aside(() => TellNamesAt(words[1], PointOf(words, 2)));
      }
    }
    stop.Set();
    asks.CompleteAdding();
    hands.Join(2000);
    // At once: PowerShell takes seconds to end by itself.
    Process.GetCurrentProcess().Kill();
  }

  static Thread Start(ThreadStart work) {
    var thread = new Thread(work);
    thread.IsBackground = true;
    thread.Start();
    return thread;
  }

  // Has an app asked something on a thread of its own, which one that hangs may keep.
  static Task<T> Aside<T>(Func<T> ask) {
    return Task.Factory.StartNew(() => {
      SetThreadDpiAwarenessContext(new IntPtr(-4));
      return ask();
    }, CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);
  }

  static void Say(string line) {
    lock (saying) { Console.Out.Write(line + "\n"); Console.Out.Flush(); }
  }

  // ---- Acts, one at a time ----

  static void Work() {
    // Points are the displays' own pixels, whatever their scale (per monitor, v2).
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    hides = MagInitialize();
    foreach (string[] ask in asks.GetConsumingEnumerable()) {
      string answer;
      try {
        try {
          answer = Do(ask) + " " + ask[1];
          Say("played " + ask[1]);
        }
        finally { PutBack(); LetGo(); Return(ask[2]); }
      }
      catch (Stopped) { answer = "stopped " + ask[1]; }
      catch (Refused refused) { Uncover(); answer = "refused " + ask[1] + " " + refused.Reason; }
      catch (Exception) { Uncover(); answer = "refused " + ask[1] + " failed"; }
      Say(answer);
    }
    LetGo();
    GiveBack();
  }

  // Does what is asked, and answers how it ended.
  static string Do(string[] ask) {
    switch (ask[2]) {
      case "move": Arrive(PointOf(ask, 3)); break;
      case "click": Click(PointOf(ask, 3), ask[5], Number(ask[6]), KeysOf(ask[7])); break;
      case "drag": Drag(PointOf(ask, 3), PointOf(ask, 5), Number(ask[7])); break;
      case "scroll": Scroll(PointOf(ask, 3), ask[5], Number(ask[6])); break;
      case "press": Press(KeysOf(ask[3]), (ushort)Number(ask[4])); break;
      case "sign": Sign(KeysOf(ask[3]), ask[4][0]); break;
      case "type":
        // The app is asked nothing else until it said whether a password field has the keys.
        mayRead.Reset();
        try { Type(Encoding.Unicode.GetString(Convert.FromBase64String(ask[3]))); } finally { mayRead.Set(); }
        break;
      case "erase": Erase(Number(ask[3]), Number(ask[4])); break;
      case "back": GiveBack(); break;
      case "leave": lent = false; Uncover(); break;
      case "keeps": return lent ? "yes" : "no";
      case "holds": return Holding() ? "yes" : "no";
      default: throw new Refused("failed");
    }
    return "done";
  }

  static int Number(string word) { return Int32.Parse(word, CultureInfo.InvariantCulture); }

  static Point PointOf(string[] ask, int from) {
    var point = new Point();
    point.X = Number(ask[from]);
    point.Y = Number(ask[from + 1]);
    return point;
  }

  static List<ushort> KeysOf(string word) {
    var keys = new List<ushort>();
    if (word != "-") foreach (string key in word.Split(',')) keys.Add((ushort)Number(key));
    return keys;
  }

  // Waits, unless the app stops the act, which ends it here.
  static void Pause(int milliseconds) {
    if (stop.WaitOne(milliseconds)) throw new Stopped();
  }

  // ---- What is held ----

  // How to let go of what is pressed now, the last pressed last.
  static readonly List<Input> held = new List<Input>();
  static readonly Stopwatch sinceHeld = new Stopwatch();

  static void Send(params Input[] inputs) {
    if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input))) != inputs.Length) throw NotTaken();
  }

  static Refused NotTaken() { return new Refused(Shielded() ? "protected" : "failed"); }

  static void Hold(Input release, params Input[] press) {
    Pause(0);
    held.Add(release);
    sinceHeld.Restart();
    Send(press);
  }

  // What the system does not take now, as behind its own secure desktop, is let go of after the next act.
  static void LetGo() {
    for (int at = held.Count - 1; at >= 0; at--) {
      var release = new Input[] { held[at] };
      if (SendInput(1, release, Marshal.SizeOf(typeof(Input))) == 1) held.RemoveAt(at);
    }
  }

  // ---- The mouse ----

  static Input Mouse(uint flags, int data) {
    var input = new Input();
    input.Of.Mouse.Flags = flags;
    input.Of.Mouse.Data = data;
    input.Of.Mouse.Extra = new UIntPtr(Mark);
    return input;
  }

  // The pointer at a pixel of the whole desktop, which the system counts in
  // 65536ths of it: rounded up, as the system rounds down to the pixel.
  static Input At(Point at) {
    long left = GetSystemMetrics(76), top = GetSystemMetrics(77), width = GetSystemMetrics(78), height = GetSystemMetrics(79);
    // MOVE | VIRTUALDESK | ABSOLUTE
    Input input = Mouse(0x0001 | 0x4000 | 0x8000, 0);
    input.Of.Mouse.X = (int)(((at.X - left) * 65536 + width - 1) / width);
    input.Of.Mouse.Y = (int)(((at.Y - top) * 65536 + height - 1) / height);
    return input;
  }

  static Point PointerNow() {
    Point at;
    if (!GetCursorPos(out at)) throw NotTaken();
    return at;
  }

  // ---- The loan of the pointer ----

  // Whether the hands have the pointer, where the person had it, and where the hands last put it.
  static bool lent;
  static Point home, last;
  // Held while the hands move the pointer, for whoever compares where it is with where they put it.
  static readonly object loan = new object();

  // Has the pointer at a place, as the hands' doing.
  static void Put(Point at, params Input[] moves) {
    lock (loan) {
      Send(moves);
      last = at;
    }
  }

  // The buttons, whichever is the main one, and Shift, Ctrl, Alt and the Windows keys.
  static readonly int[] Buttons = { 0x01, 0x02, 0x04, 0x05, 0x06 };
  static readonly int[] Modifiers = { 0x10, 0x11, 0x12, 0x5B, 0x5C };

  static bool Down(int[] keys) {
    foreach (int key in keys) if (GetAsyncKeyState(key) < 0) return true;
    return false;
  }

  static bool Holding() { return Down(Buttons) || Down(Modifiers); }

  // A setting of the system's, or what it is by default where the system does not have it.
  static int Setting(uint what, int usual) {
    int value;
    return SystemParametersInfoW(what, 0, out value, 0) ? value : usual;
  }

  // SPI_GETACTIVEWINDOWTRACKING: whether the window under the pointer has the keys.
  static bool KeysFollowPointer() { return Setting(0x1000, 0) != 0; }

  // Off every screen, kept in by an app, or moved by the person meanwhile: nothing is pressed there.
  static void RefuseElsewhere(Point at) {
    Point now = PointerNow();
    if (now.X == at.X && now.Y == at.Y) return;
    last = now;
    throw new Refused("failed");
  }

  // Puts the pointer there, from right beside it, so that what is there sees it
  // move, and refuses to go on when what is there is protected.
  static void Arrive(Point at) {
    RefuseProtected(GetForegroundWindow());
    if (Holding()) throw new Refused("person");
    Pause(0);
    if (!lent) last = home = PointerNow();
    lent = true;
    Cover();
    var beside = at;
    beside.X += at.X - 2 < GetSystemMetrics(76) ? 2 : -2;
    Put(at, At(beside), At(at));
    RefuseElsewhere(at);
    Pause(20);
    RefuseProtected(GetForegroundWindow());
    RefuseProtected(WindowFromPoint(at));
  }

  // After an act at a point, the pointer goes back once the app took it up. It
  // stays after a move, whose use is what shows under it, and where going back
  // would take the keys along.
  static void Return(string act) {
    bool goesBack = act == "click" || act == "drag" || act == "scroll";
    if (!lent || !goesBack || KeysFollowPointer()) return;
    Thread.Sleep(120);
    GiveBack();
  }

  // Back by what the hands moved it, so what the person moved it meanwhile
  // stays. With their button down, it would drag what they pressed. What the
  // system does not take now, as with a protected window in front, is given
  // back after the next act, or when asked again.
  static void GiveBack() {
    try { MoveBack(); } finally { Uncover(); }
  }

  static void MoveBack() {
    if (!lent) return;
    if (Down(Buttons) || (home.X == last.X && home.Y == last.Y)) {
      lent = false;
      return;
    }
    Point now, then;
    if (!GetCursorPos(out now)) return;
    var back = now;
    back.X += home.X - last.X;
    back.Y += home.Y - last.Y;
    if (SendInput(1, new Input[] { At(back) }, Marshal.SizeOf(typeof(Input))) != 1) return;
    if (GetCursorPos(out then)) lent = then.X == now.X && then.Y == now.Y;
  }

  // ---- The pointer out of sight ----

  // Whether the system lets us hide its pointer, and whether it is hidden.
  static bool hides, hidden;
  // The window the copy of it is drawn in, which lets everything through, and what of the copy is left of and above the place it points at.
  static IntPtr copy;
  static int hotX, hotY;

  // Leaves a copy of the pointer where the person has it, and only then hides
  // the pointer itself: at no moment do they see none. Where a copy cannot be
  // made, theirs stays in sight and jumps.
  static void Cover() {
    if (hidden || !hides || copy == IntPtr.Zero) return;
    var cursor = new CursorInfo();
    cursor.Size = Marshal.SizeOf(typeof(CursorInfo));
    if (!GetCursorInfo(ref cursor)) return;
    lock (loan) {
      // Out of sight already, as while they type, it has no copy to leave.
      if (cursor.Flags == 1) {
        if (!DrawCopy(cursor.Cursor)) return;
        DwmFlush();
      }
      hidden = MagShowSystemCursor(false);
      if (!hidden) Blank();
    }
  }

  static void Uncover() {
    lock (loan) {
      if (!hidden) return;
      hidden = false;
      MagShowSystemCursor(true);
      Blank();
    }
  }

  // The person moves their mouse meanwhile: the copy goes along as the pointer
  // would. Never waits: the thread that hides the pointer has the lock while
  // it waits for this one, whose window the copy is. Their next move is as good.
  static void Follow() {
    Point now;
    if (!Monitor.TryEnter(loan)) return;
    try {
      if (!hidden || !GetCursorPos(out now)) return;
      var at = new Point();
      at.X = home.X + now.X - last.X - hotX;
      at.Y = home.Y + now.Y - last.Y - hotY;
      UpdateLayeredWindow(copy, IntPtr.Zero, ref at, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, 0, IntPtr.Zero, 0);
    }
    finally { Monitor.Exit(loan); }
  }

  static void Blank() {
    hotX = hotY = 0;
    Draw(new int[1], 1, 1);
  }

  // The size the system draws its own pointers at there: the one the person
  // chose, at the screen's scale.
  static int PointerSize() {
    uint across, down;
    // MONITOR_DEFAULTTONEAREST, MDT_EFFECTIVE_DPI
    if (GetDpiForMonitor(MonitorFromPoint(home, 2), 0, out across, out down) != 0) across = 96;
    object chosen = Microsoft.Win32.Registry.GetValue(@"HKEY_CURRENT_USER\Control Panel\Cursors", "CursorBaseSize", null);
    return (int)((chosen is int ? (int)chosen : 32) * across / 96);
  }

  static bool DrawCopy(IntPtr cursor) {
    IntPtr sized = IntPtr.Zero;
    var info = new IconInfo();
    info.Size = Marshal.SizeOf(typeof(IconInfo));
    try {
      if (!GetIconInfoExW(cursor, ref info)) return false;
      int width, height;
      if (!SizeOf(info, out width, out height)) return false;
      // One of the system's comes in several sizes, and an app's own as it is.
      int size = PointerSize();
      if ((info.Resource != 0 || info.Name != "") && size != width) {
        // IMAGE_CURSOR, LR_COPYFROMRESOURCE
        sized = CopyImage(cursor, 2, size, size, 0x4000);
        if (sized != IntPtr.Zero) {
          Forget(info);
          if (!GetIconInfoExW(sized, ref info) || !SizeOf(info, out width, out height)) return false;
          cursor = sized;
        }
      }
      // What lets the ground through differs between a black one and a white
      // one. What inverts it, as the text cursor may, is drawn black.
      int[] dark = Drawn(cursor, width, height, 0), light = Drawn(cursor, width, height, 0xFFFFFF);
      if (dark == null || light == null) return false;
      var pixels = new int[width * height];
      for (int at = 0; at < pixels.Length; at++) {
        int through = (light[at] >> 8 & 0xFF) - (dark[at] >> 8 & 0xFF);
        pixels[at] = through < 0 ? unchecked((int)0xFF000000) : (255 - through) << 24 | (dark[at] & 0xFFFFFF);
      }
      hotX = info.X;
      hotY = info.Y;
      // Above the bar too: HWND_TOPMOST; NOSIZE, NOMOVE, NOACTIVATE.
      SetWindowPos(copy, new IntPtr(-1), 0, 0, 0, 0, 0x13);
      return Draw(pixels, width, height);
    }
    finally {
      Forget(info);
      if (sized != IntPtr.Zero) DestroyCursor(sized);
    }
  }

  static void Forget(IconInfo info) {
    if (info.Mask != IntPtr.Zero) DeleteObject(info.Mask);
    if (info.Color != IntPtr.Zero) DeleteObject(info.Color);
  }

  static bool SizeOf(IconInfo info, out int width, out int height) {
    Bitmap bitmap;
    bool found = GetObjectW(info.Color != IntPtr.Zero ? info.Color : info.Mask, Marshal.SizeOf(typeof(Bitmap)), out bitmap) != 0;
    width = bitmap.Width;
    // One with no colors has both its masks in one, the second below the first.
    height = info.Color != IntPtr.Zero ? bitmap.Height : bitmap.Height / 2;
    return found && width > 0 && height > 0;
  }

  // Pixels to draw on, their rows from the top down.
  static IntPtr Canvas(int width, int height, out IntPtr pixels, out IntPtr bitmap) {
    var header = new BitmapHeader();
    header.Size = Marshal.SizeOf(typeof(BitmapHeader));
    header.Width = width;
    header.Height = -height;
    header.Planes = 1;
    header.Bits = 32;
    IntPtr canvas = CreateCompatibleDC(IntPtr.Zero);
    bitmap = CreateDIBSection(canvas, ref header, 0, out pixels, IntPtr.Zero, 0);
    if (bitmap != IntPtr.Zero) SelectObject(canvas, bitmap);
    return canvas;
  }

  // A cursor over one color.
  static int[] Drawn(IntPtr cursor, int width, int height, int ground) {
    IntPtr data, bitmap;
    IntPtr canvas = Canvas(width, height, out data, out bitmap);
    try {
      if (bitmap == IntPtr.Zero) return null;
      var pixels = new int[width * height];
      for (int at = 0; at < pixels.Length; at++) pixels[at] = ground;
      Marshal.Copy(pixels, 0, data, pixels.Length);
      // DI_NORMAL
      if (!DrawIconEx(canvas, 0, 0, cursor, width, height, 0, IntPtr.Zero, 3)) return null;
      Marshal.Copy(data, pixels, 0, pixels.Length);
      return pixels;
    }
    finally {
      DeleteDC(canvas);
      if (bitmap != IntPtr.Zero) DeleteObject(bitmap);
    }
  }

  // Draws the copy's window, whose pixels hold how much of them there is, where the pointer was.
  static bool Draw(int[] pixels, int width, int height) {
    IntPtr data, bitmap;
    IntPtr canvas = Canvas(width, height, out data, out bitmap);
    try {
      if (bitmap == IntPtr.Zero) return false;
      Marshal.Copy(pixels, 0, data, pixels.Length);
      Point at = home, size = new Point(), from = new Point();
      at.X -= hotX;
      at.Y -= hotY;
      size.X = width;
      size.Y = height;
      // AC_SRC_OVER in full, AC_SRC_ALPHA; ULW_ALPHA
      uint blend = 0x01FF0000;
      return UpdateLayeredWindow(copy, IntPtr.Zero, ref at, ref size, canvas, ref from, 0, ref blend, 2);
    }
    finally {
      DeleteDC(canvas);
      if (bitmap != IntPtr.Zero) DeleteObject(bitmap);
    }
  }

  // ---- Presses of the mouse ----

  // The last press of a button, which one soon after it at the same place would
  // make a double click of.
  static readonly Stopwatch sincePress = new Stopwatch();
  static Point lastPress;
  static uint lastButton;

  static void NotADoubleClick(Point at, uint button) {
    if (button != lastButton || Math.Abs(at.X - lastPress.X) > GetSystemMetrics(36) || Math.Abs(at.Y - lastPress.Y) > GetSystemMetrics(37)) return;
    long left = GetDoubleClickTime() + 20 - sincePress.ElapsedMilliseconds;
    if (left > 0) Pause((int)left);
  }

  // LEFTDOWN, RIGHTDOWN or MIDDLEDOWN; each one's release is the next bit.
  // "left" is the main button, which a person may have put on the right.
  static uint ButtonOf(string name) {
    bool swapped = GetSystemMetrics(23) != 0;
    return name == "middle" ? 0x20u : (name == "right") != swapped ? 0x08u : 0x02u;
  }

  // The place and the button go in one call: nothing the person moves comes between them.
  static void HoldButton(Point at, uint button) {
    Hold(Mouse(button << 1, 0), At(at), Mouse(button, 0));
    sincePress.Restart();
    lastPress = at;
    lastButton = button;
  }

  static void LetGoOfButton(Point at, uint button) {
    Send(At(at), Mouse(button << 1, 0));
    held.RemoveAt(held.Count - 1);
  }

  static void Click(Point at, string name, int times, List<ushort> keys) {
    uint button = ButtonOf(name);
    Arrive(at);
    NotADoubleClick(at, button);
    foreach (ushort key in keys) HoldKey(key);
    for (int time = 0; time < times; time++) {
      if (time > 0) Pause(50);
      HoldButton(at, button);
      Pause(20);
      LetGoOfButton(at, button);
    }
    // An app just come to is ready to say whether a password has the keys by the time text follows.
    LookForPassword();
  }

  // Whether a drag is under way, and where it began.
  static bool grabbed;
  static Point grabbedAt;

  static void Drag(Point from, Point to, int lasts) {
    uint button = ButtonOf("left");
    RefuseProtected(WindowFromPoint(to));
    Arrive(from);
    NotADoubleClick(from, button);
    grabbedAt = from;
    grabbed = true;
    HoldButton(from, button);
    // Time to pick up what is dragged, and then for the place to take it.
    Pause(80);
    Travel(from, to, lasts);
    Pause(80);
    grabbed = false;
    LetGoOfButton(to, button);
  }

  // The way of travelBetween, in screenTravel.ts, which the page draws the bot's own pointer along.
  static void Travel(Point from, Point to, int lasts) {
    double across = to.X - from.X, down = to.Y - from.Y;
    var clock = Stopwatch.StartNew();
    for (double gone = 0; gone < 1 && lasts > 0; gone = clock.Elapsed.TotalMilliseconds / lasts) {
      double eased = gone < 0.5 ? 4 * Math.Pow(gone, 3) : 1 - Math.Pow(2 - 2 * gone, 3) / 2;
      var step = new Point();
      step.X = from.X + (int)Math.Round(across * eased);
      step.Y = from.Y + (int)Math.Round(down * eased);
      Put(step, At(step));
      Pause(8);
    }
    Put(to, At(to));
    RefuseElsewhere(to);
  }

  // Ends a drag that was stopped where it began, so that nothing is moved.
  static void PutBack() {
    if (!grabbed) return;
    grabbed = false;
    Point now;
    if (!GetCursorPos(out now)) return;
    lock (loan) {
      // What the person moved it since is still theirs once it went back.
      last.X = grabbedAt.X - (now.X - last.X);
      last.Y = grabbedAt.Y - (now.Y - last.Y);
      SendInput(1, new Input[] { At(grabbedAt) }, Marshal.SizeOf(typeof(Input)));
    }
  }

  static void Scroll(Point at, string direction, int steps) {
    Arrive(at);
    // SPI_GETMOUSEWHEELROUTING: to the window under the pointer (2), unless the
    // person has it go to the one with the keys.
    if (Setting(0x201C, 2) != 2 && GetAncestor(WindowFromPoint(at), 2) != GetForegroundWindow()) throw new Refused("failed");
    // HWHEEL and WHEEL, a notch (WHEEL_DELTA) at a time.
    uint wheel = direction == "left" || direction == "right" ? 0x1000u : 0x0800u;
    int notch = direction == "up" || direction == "right" ? 120 : -120;
    for (int step = 0; step < steps; step++) {
      Send(At(at), Mouse(wheel, notch));
      Pause(15);
    }
  }

  // ---- The keyboard ----

  static Input Key(ushort key, ushort scan, uint flags) {
    var input = new Input();
    input.Type = 1;
    input.Of.Key.Key = key;
    input.Of.Key.Scan = scan;
    input.Of.Key.Flags = flags;
    input.Of.Key.Extra = new UIntPtr(Mark);
    return input;
  }

  static void HoldKey(ushort key) {
    ushort scan = (ushort)MapVirtualKeyExW(key, 0, LayoutInUse());
    // EXTENDEDKEY: the keys between the letters and the number pad, whose own twins they are told from by it, and the Windows key.
    uint extended = (key >= 0x21 && key <= 0x2E) || key == 0x5B ? 1u : 0u;
    Hold(Key(key, scan, extended | 2), Key(key, scan, extended));
  }

  static void Press(List<ushort> keys, ushort key) {
    RefuseProtected(GetForegroundWindow());
    string writes = key == 0x0D ? "\r" : key == 0x09 ? "\t" : key == 0x20 ? " " : null;
    IntPtr control = KeysOwnerNow();
    if (writes != null && keys.Count == 0 && LosesKeys(control)) {
      Hand(control, writes);
      return;
    }
    foreach (ushort other in keys) HoldKey(other);
    HoldKey(key);
    Pause(15);
  }

  static IntPtr LayoutInUse() {
    uint process;
    return GetKeyboardLayout(GetWindowThreadProcessId(GetForegroundWindow(), out process));
  }

  // The key of a letter, a digit or a sign on the layout of the window that has the keys.
  static void Sign(List<ushort> keys, char character) {
    IntPtr layout = LayoutInUse();
    short found = VkKeyScanExW(character, layout);
    ushort key = OfItsOwn(character, layout);
    int behind = 0;
    if (key == 0 && found != -1) {
      key = (ushort)(found & 0xFF);
      behind = (found >> 8) & 0xFF;
    }
    if (keys.Count == 0) {
      IntPtr control = KeysOwnerNow();
      if (LosesKeys(control)) {
        RefuseProtected(GetForegroundWindow());
        Hand(control, character.ToString());
        return;
      }
      // Alone, it is there to be written: a key that would not write it (a dead key waits for the next letter) is not pressed.
      bool dead = (MapVirtualKeyExW(key, 2, layout) & 0x80000000) != 0;
      if (key != 0 && behind == 0 && !dead) {
        Press(keys, key);
        return;
      }
      RefuseProtected(GetForegroundWindow());
      Write(character.ToString());
      return;
    }
    // In a shortcut, letters and digits go by a virtual key they have on every
    // layout. A sign may be behind Shift, which is held too. One behind AltGr,
    // which is Ctrl and Alt and would make it another shortcut, or on no key at
    // all, takes the key a US keyboard has it on, which apps know it by.
    if (Char.IsLetterOrDigit(character)) key = (ushort)Char.ToUpperInvariant(character);
    else if (key == 0 || behind > 1) key = OnUsKeyboard(character);
    else if (behind == 1 && !keys.Contains(0x10)) keys.Add(0x10);
    Press(keys, key);
  }

  // The key that writes a sign with nothing held, or 0. Asked for a sign, the
  // system may give another key that has it behind AltGr: on a Brazilian
  // keyboard, Q for the slash that has its own key.
  static ushort OfItsOwn(char sign, IntPtr layout) {
    // The keys of signs, VK_OEM_1 to VK_OEM_102: not the number pad's.
    for (ushort key = 0xBA; key <= 0xE2; key++) if (MapVirtualKeyExW(key, 2, layout) == sign) return key;
    return 0;
  }

  static ushort OnUsKeyboard(char sign) {
    switch (sign) {
      case ';': return 0xBA;
      case '=': return 0xBB;
      case ',': return 0xBC;
      case '-': return 0xBD;
      case '.': return 0xBE;
      case '/': return 0xBF;
      case '\x60': return 0xC0;
      case '[': return 0xDB;
      case '\\': return 0xDC;
      case ']': return 0xDD;
      case '\'': return 0xDE;
      default: throw new Refused("failed");
    }
  }

  // Characters, whatever the layout has (KEYEVENTF_UNICODE).
  static void Write(string text) {
    var burst = new List<Input>();
    foreach (char unit in text) {
      burst.Add(Key(0, unit, 4));
      burst.Add(Key(0, unit, 4 | 2));
    }
    Pause(0);
    Send(burst.ToArray());
  }

  // The control the Notepad of Windows 11 writes in drops the keys that come
  // while it marks a misspelled word, from a keyboard too. Text handed to it as
  // its own arrives whole.
  static bool LosesKeys(IntPtr control) {
    var name = new StringBuilder(64);
    return GetClassNameW(control, name, name.Capacity) > 0 && name.ToString() == "RichEditD2DPT";
  }

  static void Hand(IntPtr control, string text) {
    Pause(0);
    IntPtr answer;
    // EM_REPLACESEL, which can be undone, and SMTO_ABORTIFHUNG.
    if (SendMessageTimeoutW(control, 0xC2, new IntPtr(1), text, 2, 5000, out answer) == IntPtr.Zero) throw NotTaken();
  }

  // Text, a few characters at a time, so it stops soon when told to. It never
  // goes to a password field: the first characters wait a moment for the app to
  // say, and the rest stop as soon as it does.
  static void Type(string text) {
    // The press before may have moved the keys, which the app takes a moment to do.
    long left = 150 - sinceHeld.ElapsedMilliseconds;
    if (sinceHeld.IsRunning && left > 0) Pause((int)left);
    IntPtr owner = IntPtr.Zero;
    bool handed = false;
    Task<bool> look = null;
    var looked = new Stopwatch();
    int at = 0;
    while (at < text.Length) {
      IntPtr now = KeysOwnerNow();
      if (look == null || now != owner) {
        RefuseProtected(GetForegroundWindow());
        look = LookForPassword();
        looked.Restart();
        owner = now;
        handed = LosesKeys(owner);
        if (WaitHandle.WaitAny(new WaitHandle[] { stop, ((IAsyncResult)look).AsyncWaitHandle }, 1000) == 0) throw new Stopped();
      }
      if (look.IsCompleted) {
        if (look.Result) throw new Refused("password");
        if (looked.ElapsedMilliseconds > 100) {
          look = LookForPassword();
          looked.Restart();
        }
      }
      // Handed over at once, it is one thing to undo.
      int until = handed ? text.Length : Math.Min(at + 8, text.Length);
      // Both halves of a surrogate pair go together.
      if (until < text.Length && Char.IsLowSurrogate(text[until])) until++;
      string piece = text.Substring(at, until - at);
      if (handed) Hand(owner, piece); else Write(piece);
      at = until;
      Pause(10);
    }
  }

  // Takes back what was typed last, as Backspace does: a character as a person
  // counts them each time, which may be several units of the text.
  static void Erase(int characters, int units) {
    RefuseProtected(GetForegroundWindow());
    IntPtr control = KeysOwnerNow();
    if (LosesKeys(control)) {
      int from = 0, to = 0;
      IntPtr answer;
      Pause(0);
      // EM_GETSEL, then EM_SETSEL: what is before the caret goes as one thing to undo.
      if (SendMessageTimeoutW(control, 0xB0, ref from, ref to, 2, 5000, out answer) == IntPtr.Zero) throw NotTaken();
      if (from != to || from < units) throw new Refused("failed");
      if (SendMessageTimeoutW(control, 0xB1, new IntPtr(from - units), new IntPtr(to), 2, 5000, out answer) == IntPtr.Zero) throw NotTaken();
      Hand(control, "");
      return;
    }
    for (int time = 0; time < characters; time++) {
      HoldKey(0x08);
      LetGo();
      Pause(4);
    }
    // It moved the keys nowhere: text may follow at once.
    sinceHeld.Reset();
  }

  // ---- What the hands refuse ----

  // The control with the keys, or the window it is in when it is not said.
  static IntPtr KeysOwnerNow() {
    var owner = new KeysOwner();
    owner.Size = Marshal.SizeOf(typeof(KeysOwner));
    return GetGUIThreadInfo(0, ref owner) && owner.Focus != IntPtr.Zero ? owner.Focus : GetForegroundWindow();
  }

  // Whether the system shows its own desktop (a rights prompt, the lock screen), which no app reaches.
  static bool Shielded() {
    // DESKTOP_READOBJECTS
    IntPtr desktop = OpenInputDesktop(0, false, 1);
    if (desktop == IntPtr.Zero) return true;
    CloseDesktop(desktop);
    return false;
  }

  // The system takes input for a window with more rights than ours, drops it,
  // and does not say so. While such a window is in front it drops all of it,
  // whatever it is for, the pointer's moves too.
  static void RefuseProtected(IntPtr window) {
    if (Protected(window)) throw new Refused("protected");
  }

  static bool Protected(IntPtr window) {
    if (Shielded()) return true;
    uint id;
    if (window == IntPtr.Zero || GetWindowThreadProcessId(window, out id) == 0) return false;
    // PROCESS_QUERY_LIMITED_INFORMATION
    IntPtr process = OpenProcess(0x1000, false, id);
    if (process == IntPtr.Zero) return true;
    try { return LevelOf(process) > level; } finally { CloseHandle(process); }
  }

  // A process's integrity level; the highest when it does not let us read it, as only one above ours does.
  static int LevelOf(IntPtr process) {
    IntPtr token;
    // TOKEN_QUERY
    if (!OpenProcessToken(process, 8, out token)) return Int32.MaxValue;
    IntPtr data = Marshal.AllocHGlobal(256);
    try {
      int needed;
      // TokenIntegrityLevel: a pointer to a SID whose last part is the level.
      if (!GetTokenInformation(token, 25, data, 256, out needed)) return Int32.MaxValue;
      IntPtr sid = Marshal.ReadIntPtr(data);
      return Marshal.ReadInt32(GetSidSubAuthority(sid, (uint)Marshal.ReadByte(GetSidSubAuthorityCount(sid)) - 1));
    } finally {
      Marshal.FreeHGlobal(data);
      CloseHandle(token);
    }
  }

  // Whether a password field has the keys, asked aside, as the app that has them
  // answers. An app drawn by Chromium answers with the pane it is in until it
  // has readied what it tells of itself, which the first look makes it do.
  static Task<bool> LookForPassword() {
    return Task.Run(() => {
      var clock = Stopwatch.StartNew();
      try {
        for (;;) {
          AutomationElement focused = AutomationElement.FocusedElement;
          if (focused == null) return false;
          AutomationElement.AutomationElementInformation said = focused.Current;
          if (said.IsPassword) return true;
          if (said.FrameworkId != "Chrome" || said.ControlType != ControlType.Pane || clock.ElapsedMilliseconds > 5000) return false;
          Thread.Sleep(50);
        }
      } catch (Exception) { return false; }
    });
  }

  // ---- What can be pressed ----

  // UI Automation as the system has it: what .NET makes of it waits for an app
  // up to twenty seconds, with no way to say less. Methods are called by their
  // place in the interface, so those before one that is used are named by it.

  [ComImport, Guid("352ffba8-0973-437c-a61f-f64cafd81df9"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ICondition { }

  [ComImport, Guid("b32a92b5-bc25-4078-9c08-d7ee95c48e03"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFacts {
    void AddProperty(int property);
  }

  [ComImport, Guid("14314595-b4bc-4055-95f2-58f2e42c9855"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IElements { int GetLength(); IElement GetElement(int nth); }

  [ComImport, Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IElement {
    void M1(); void M2(); void M3(); void M4(); void M5();
    IElements FindAllBuildCache(int scope, ICondition condition, IFacts facts);
    void M7(); void M8(); void M9();
    [return: MarshalAs(UnmanagedType.Struct)] object GetCachedPropertyValue(int property);
  }

  [ComImport, Guid("4042c624-389c-4afc-a630-9df854a541fc"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IWalker {
    void M1(); void M2(); void M3(); void M4(); void M5(); void M6();
    IElement GetParentElementBuildCache(IElement element, IFacts facts);
  }

  // IUIAutomation2, with the methods of IUIAutomation before its own.
  [ComImport, Guid("34723aff-0c9d-49d0-9896-7ab52df8cd8a"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAutomation {
    void M1(); void M2(); void M3();
    IElement ElementFromHandle(IntPtr window);
    void M5(); void M6(); void M7(); void M8();
    IElement ElementFromPointBuildCache(Point at, IFacts facts);
    void M10(); void M11(); void M12(); void M13();
    IWalker GetRawViewWalker();
    void M15(); void M16(); void M17();
    IFacts CreateCacheRequest();
    void M19(); void M20();
    ICondition CreatePropertyCondition(int property, [MarshalAs(UnmanagedType.Struct)] object value);
    void M22();
    ICondition CreateAndCondition(ICondition one, ICondition other);
    void M24(); void M25();
    ICondition CreateOrCondition(ICondition one, ICondition other);
    void M27(); void M28(); void M29(); void M30(); void M31(); void M32(); void M33(); void M34(); void M35(); void M36();
    void M37(); void M38(); void M39(); void M40(); void M41(); void M42(); void M43(); void M44(); void M45(); void M46();
    void M47(); void M48(); void M49(); void M50(); void M51(); void M52(); void M53(); void M54(); void M55(); void M56();
    void SetAutoSetFocus(int on);
    void M58();
    void SetConnectionTimeout(uint milliseconds);
    void M60();
    void SetTransactionTimeout(uint milliseconds);
  }

  const int Bounds = 30001, Kind = 30003, NameOf = 30005, Enabled = 30010, Password = 30019,
    Offscreen = 30022, Framework = 30024, Expands = 30028, Invokes = 30031, Selects = 30036;
  const int Button = 50000, MenuBar = 50010, SplitButton = 50031, TitleBar = 50037;
  // Button, CheckBox, ComboBox, Edit, Hyperlink, ListItem, MenuItem, RadioButton, TabItem, TreeItem, DataItem, SplitButton, HeaderItem
  static readonly int[] Pressed = { 50000, 50002, 50003, 50004, 50005, 50007, 50011, 50013, 50019, 50024, 50029, SplitButton, 50035 };
  // ComboBox, Edit, Hyperlink, TabItem
  static readonly int[] Leading = { 50003, 50004, 50005, 50019 };
  // ListItem, TreeItem, DataItem
  static readonly int[] Rows = { 50007, 50024, 50029 };
  // What may say it is out of sight while what it holds is not, as in Explorer and in menus: TreeItem, Window, Pane
  static readonly int[] Holders = { 50024, 50032, 50033 };
  // What holds nothing else to press: Button, CheckBox, Edit, Hyperlink, Image, RadioButton, ScrollBar, Text, Thumb, Separator
  static readonly int[] Ends = { 50000, 50002, 50004, 50005, 50006, 50013, 50014, 50020, 50027, 50038 };

  // How long a read goes on, in ms.
  const int ReadsFor = 1500;
  const int MostThings = 200, LongestName = 200;

  static readonly BlockingCollection<string> reads = new BlockingCollection<string>();
  static volatile string newest = "";
  // Not set while text is being typed.
  static readonly ManualResetEvent mayRead = new ManualResetEvent(true);
  static volatile IAutomation automation;
  // What is gone through: neither what is out of sight, nor what cannot be used, nor a password field.
  static ICondition shown;
  // What is asked of each thing. Never its value: what is written in a field is not told.
  static IFacts facts;
  // The last walk through each window. Where one has yet to be answered, no other sets off.
  static readonly Dictionary<IntPtr, Task<bool>> walks = new Dictionary<IntPtr, Task<bool>>();

  static void OpenAutomation() {
    // CUIAutomation8
    var opened = (IAutomation)Activator.CreateInstance(System.Type.GetTypeFromCLSID(new Guid("e22ad333-b25f-460c-83d0-0581107395c9")));
    opened.SetAutoSetFocus(0);
    // The system keeps to these only in part, so no one waits for an answer alone.
    opened.SetConnectionTimeout((uint)ReadsFor);
    opened.SetTransactionTimeout((uint)ReadsFor);
    ICondition within = opened.CreatePropertyCondition(Offscreen, false);
    foreach (int kind in Holders) within = opened.CreateOrCondition(within, opened.CreatePropertyCondition(Kind, kind));
    shown = opened.CreateAndCondition(within,
      opened.CreateAndCondition(opened.CreatePropertyCondition(Enabled, true), opened.CreatePropertyCondition(Password, false)));
    facts = opened.CreateCacheRequest();
    foreach (int fact in new int[] { Bounds, Kind, NameOf, Password, Offscreen, Framework, Expands, Invokes, Selects }) facts.AddProperty(fact);
    automation = opened;
  }

  // Whether the person sees it as they see an app's window, or a part of one.
  static bool InSight(IntPtr window) {
    int cloaked;
    uint kept;
    if (window == IntPtr.Zero || !IsWindowVisible(window) || IsIconic(window)) return false;
    // DWMWA_CLOAKED: on another desktop, or a store app put away.
    if (DwmGetWindowAttribute(window, 14, out cloaked, 4) == 0 && cloaked != 0) return false;
    // What is kept out of pictures, as the app's own bar is, is not read either.
    if (GetWindowDisplayAffinity(window, out kept) && kept != 0) return false;
    // TRANSPARENT: clicks go through it. LAYERED, NOACTIVATE and TOOLWINDOW:
    // it only draws over the others, and asking such a one can end this program.
    int style = GetWindowLongW(window, -20);
    return (style & 0x20) == 0 && (style & 0x08080080) != 0x08080080;
  }

  // The window the person is in, after what its app shows over it, such as a menu.
  static List<IntPtr> InUse() {
    var over = new List<IntPtr>();
    IntPtr keys = GetForegroundWindow(), front = IntPtr.Zero;
    bool known = InSight(keys);
    // GW_HWNDNEXT: the next one down.
    for (IntPtr at = GetTopWindow(IntPtr.Zero); at != IntPtr.Zero && front == IntPtr.Zero; at = GetWindow(at, 2)) {
      if (!InSight(at)) continue;
      over.Add(at);
      // While the bar has the keys, it is the first under those kept above all others (TOPMOST).
      if (known ? at == keys : (GetWindowLongW(at, -20) & 0x8) == 0) front = at;
    }
    // Some of the system's own, as Start, are over all others and not told among them.
    if (known && front == IntPtr.Zero) return new List<IntPtr> { keys };
    uint process, other;
    GetWindowThreadProcessId(front, out process);
    over.RemoveAll(window => GetWindowThreadProcessId(window, out other) == 0 || other != process);
    return over;
  }

  static void Read() {
    try { OpenAutomation(); } catch (Exception) { }
    foreach (string id in reads.GetConsumingEnumerable()) {
      var told = new StringBuilder();
      bool whole = false;
      try { whole = automation != null && ReadInUse(id, told); } catch (Exception) { }
      Say("told " + id + " " + Coded((whole ? "whole" : "cut") + told));
    }
  }

  // Reads the app the person is in, and answers whether that was all of it.
  static bool ReadInUse(string id, StringBuilder told) {
    var clock = Stopwatch.StartNew();
    List<IntPtr> windows = InUse();
    bool whole = windows.Count > 0;
    foreach (IntPtr window in windows) {
      long left = ReadsFor - clock.ElapsedMilliseconds;
      Task<bool> before;
      bool busy = walks.TryGetValue(window, out before) && !before.IsCompleted;
      if (left <= 0 || busy || IsHungAppWindow(window) || Protected(window)) { whole = false; continue; }
      Rect frame;
      // DWMWA_EXTENDED_FRAME_BOUNDS: without the edges that do not show.
      if (DwmGetWindowAttribute(window, 9, out frame, 16) != 0) continue;
      var found = new List<string>();
      bool over = false;
      IntPtr read = window;
      Task<bool> walk = Aside(() => Walk(read, frame, (thing, area) => {
        lock (found) {
          if (over || newest != id || found.Count == MostThings) return false;
          string name = NameIn(thing);
          if (name != "") found.Add(String.Format(CultureInfo.InvariantCulture, "\n{0}\t{1}\t{2}\t{3}\t{4}\t{5}",
            Leads(thing) ? "leads" : "acts", area.Left, area.Top, area.Right - area.Left, area.Bottom - area.Top, name));
          return true;
        }
      }));
      walks[window] = walk;
      try { whole &= walk.Wait((int)left) && walk.Result; } catch (AggregateException) { whole = false; }
      lock (found) {
        over = true;
        foreach (string line in found) told.Append(line);
      }
    }
    return whole;
  }

  // Goes through what a window shows of an area, from the outside in, and has
  // each thing there that can be pressed taken; until one is not. A level of a
  // part is one question, as a page may be far longer than what shows of it,
  // and an app draws nothing while it answers. Answers whether it saw all.
  static bool Walk(IntPtr window, Rect within, Func<IElement, Rect, bool> take) {
    // Each with its kind.
    var parts = new Queue<KeyValuePair<IElement, int>>();
    parts.Enqueue(new KeyValuePair<IElement, int>(automation.ElementFromHandle(window), 0));
    bool whole = true;
    while (parts.Count > 0) {
      mayRead.WaitOne();
      KeyValuePair<IElement, int> of = parts.Dequeue();
      IElements inside;
      // TreeScope_Children. A part may be gone by the time it is asked.
      try { inside = of.Key.FindAllBuildCache(2, shown, facts); }
      catch (COMException) { whole = false; continue; }
      int length = inside == null ? 0 : inside.GetLength();
      for (int nth = 0; nth < length; nth++) {
        IElement part = inside.GetElement(nth);
        int kind = (int)part.GetCachedPropertyValue(Kind);
        // A title bar's own buttons and menu are the window's: they tell nothing of the app,
        // and the menu's "System" would share its name with what the app shows.
        if (of.Value == TitleBar && (kind == MenuBar || kind == Button)) continue;
        Rect area = AreaOf(part);
        // One with no size of its own may hold others that have.
        bool sized = area.Right > area.Left && area.Bottom > area.Top;
        area.Left = Math.Max(area.Left, within.Left);
        area.Top = Math.Max(area.Top, within.Top);
        area.Right = Math.Min(area.Right, within.Right);
        area.Bottom = Math.Min(area.Bottom, within.Bottom);
        bool shows = area.Right > area.Left && area.Bottom > area.Top;
        if (sized && !shows) continue;
        if (shows && IsPressed(part, kind) && !take(part, area)) return false;
        if (Array.IndexOf(Ends, kind) < 0) parts.Enqueue(new KeyValuePair<IElement, int>(part, kind));
      }
    }
    return whole;
  }

  static bool Has(IElement thing, int fact) { return Object.Equals(thing.GetCachedPropertyValue(fact), true); }

  static bool IsWeb(IElement thing) {
    string drawnBy = thing.GetCachedPropertyValue(Framework) as string;
    return drawnBy == "Chrome" || drawnBy == "Gecko";
  }

  static bool IsPressed(IElement thing, int kind) {
    if (Has(thing, Offscreen)) return false;
    if (Has(thing, Invokes)) return true;
    // A row of a page's list may be only text.
    return Array.IndexOf(Pressed, kind) >= 0 && (Array.IndexOf(Rows, kind) < 0 || Has(thing, Selects));
  }

  // Whether a press of it only leads somewhere: into a field, to a page, a tab
  // or a menu. What a button does is not known from its kind. A row one click
  // may only select, but in a page and in the system's newer apps.
  static bool Leads(IElement thing) {
    int kind = (int)thing.GetCachedPropertyValue(Kind);
    if (Array.IndexOf(Rows, kind) >= 0) return IsWeb(thing) || thing.GetCachedPropertyValue(Framework) as string == "XAML";
    return Array.IndexOf(Leading, kind) >= 0 || (kind != SplitButton && Has(thing, Expands));
  }

  // In one line, without the keys that do the same, which follow a tab.
  static string NameIn(IElement thing) {
    string name = (thing.GetCachedPropertyValue(NameOf) as string ?? "").Split('\t')[0].Replace('\r', ' ').Replace('\n', ' ').Trim();
    return name.Length > LongestName ? "" : name;
  }

  // Where a thing is; nowhere when its app does not say.
  static Rect AreaOf(IElement thing) {
    var area = new Rect();
    var box = thing.GetCachedPropertyValue(Bounds) as double[];
    if (box == null || box.Length < 4) return area;
    area.Left = (int)Math.Round(box[0]);
    area.Top = (int)Math.Round(box[1]);
    area.Right = (int)Math.Round(box[0] + box[2]);
    area.Bottom = (int)Math.Round(box[1] + box[3]);
    return area;
  }

  static string Coded(string text) { return text == "" ? "-" : Convert.ToBase64String(Encoding.Unicode.GetBytes(text)); }

  static bool TellNamesAt(string id, Point at) {
    string found = "";
    try { found = String.Join("\n", NamesAt(at)); } catch (Exception) { }
    Say("told " + id + " " + Coded(found));
    return true;
  }

  // The names of what is at a point and of what holds it: the words on a button
  // may be all that is hit. A password field has none: its words are what is typed.
  static List<string> NamesAt(Point at) {
    var found = new List<string>();
    IWalker walker = automation.GetRawViewWalker();
    IElement thing = automation.ElementFromPointBuildCache(at, facts);
    if (thing == null) return found;
    bool tellsAll = IsWeb(thing);
    if (tellsAll) {
      // A page answers the first time from what it knew, and looks at the point only then.
      Thread.Sleep(60);
      thing = automation.ElementFromPointBuildCache(at, facts);
    }
    for (int up = 0; up < 6 && thing != null; up++) {
      if (Has(thing, Password)) return new List<string>();
      found.Add(NameIn(thing));
      tellsAll |= IsPressed(thing, (int)thing.GetCachedPropertyValue(Kind));
      thing = walker.GetParentElementBuildCache(thing, facts);
    }
    if (tellsAll) return found;
    // The system's newer apps, asked of a point, tell only the window it is in. Gone through, they tell the rest.
    var spot = new Rect();
    spot.Left = at.X;
    spot.Top = at.Y;
    spot.Right = at.X + 1;
    spot.Bottom = at.Y + 1;
    Walk(GetAncestor(WindowFromPoint(at), 2), spot, (part, area) => { found.Add(NameIn(part)); return true; });
    return found;
  }

  // ---- What the person does ----

  // Raw Input: what each mouse and keyboard sends, wherever the keys are, told
  // to a window that is never shown (RIDEV_INPUTSINK). Unlike a hook, it stands
  // in no one's way: nothing the person does waits for this program. Which key
  // it was is only compared with Esc, never kept or told.
  static void Listen(TaskCompletionSource<bool> listening) {
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    // The copy of the pointer, here as a window is served by the thread that
    // made it. LAYERED, TRANSPARENT, NOACTIVATE, TOPMOST and TOOLWINDOW; POPUP
    // and VISIBLE, though nothing shows until it is drawn; and
    // WDA_EXCLUDEFROMCAPTURE: no picture of the screen has it.
    copy = CreateWindowExW(0x080800A8, "STATIC", null, 0x90000000, 0, 0, 1, 1, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
    SetWindowDisplayAffinity(copy, 0x11);
    // HWND_MESSAGE: a window only messages reach.
    IntPtr window = CreateWindowExW(0, "STATIC", null, 0, 0, 0, 0, 0, new IntPtr(-3), IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
    // Generic desktop: mouse, keyboard. Digitizers: pen, touch screen.
    var devices = new RawDevice[] { Raw(1, 2, window), Raw(1, 6, window), Raw(13, 2, window), Raw(13, 4, window) };
    bool heard = window != IntPtr.Zero && RegisterRawInputDevices(devices, (uint)devices.Length, (uint)Marshal.SizeOf(typeof(RawDevice)));
    listening.SetResult(heard);
    if (!heard) return;
    SetTimer(window, new UIntPtr(1), 100, IntPtr.Zero);
    IntPtr data = Marshal.AllocHGlobal(4096);
    Message message;
    while (GetMessageW(out message, IntPtr.Zero, 0, 0) > 0) {
      // WM_INPUT, WM_TIMER
      if (message.Id == 0xFF) Heard(message.L, data);
      else if (message.Id == 0x113) WatchProtected();
      DispatchMessageW(ref message);
    }
  }

  static RawDevice Raw(ushort page, ushort usage, IntPtr window) {
    var device = new RawDevice();
    device.Page = page;
    device.Usage = usage;
    device.Flags = 0x100;
    device.Window = window;
    return device;
  }

  static bool protectedInFront;
  static uint lastInput;
  static Point lastPointer;

  // While a window with more rights than ours is in front, the system tells us
  // nothing of what the person does there but when they last did something, so
  // a move may hide a press. Nothing of ours counts: it takes none of it then.
  static void WatchProtected() {
    var last = new LastInput();
    last.Size = (uint)Marshal.SizeOf(typeof(LastInput));
    Point pointer;
    GetLastInputInfo(ref last);
    GetCursorPos(out pointer);
    bool before = protectedInFront;
    protectedInFront = Protected(GetForegroundWindow());
    if (before && protectedInFront && last.Time != lastInput) Tell(pointer.X != lastPointer.X || pointer.Y != lastPointer.Y ? "stirred" : "used");
    lastInput = last.Time;
    lastPointer = pointer;
  }

  static bool escapeDown;
  static readonly Stopwatch sinceEscape = new Stopwatch();
  static int lastX, lastY;

  static void Heard(IntPtr input, IntPtr data) {
    // RAWINPUTHEADER: two counts and two pointers; then the device's own.
    int header = 8 + 2 * IntPtr.Size;
    uint size = 4096;
    if (GetRawInputData(input, 0x10000003, data, ref size, (uint)header) == UInt32.MaxValue) return;
    int type = Marshal.ReadInt32(data);
    if (type == 0) HeardMouse(data + header);
    else if (type == 1) HeardKey(data + header);
    else Tell("used");
  }

  static void HeardMouse(IntPtr mouse) {
    // The device says nothing here: a touchpad's input has none, as ours has none.
    if (Marshal.ReadInt32(mouse, 20) == unchecked((int)Mark)) return;
    bool absolute = (Marshal.ReadInt16(mouse) & 1) != 0;
    int buttons = Marshal.ReadInt16(mouse, 4) & 0xFFFF, x = Marshal.ReadInt32(mouse, 12), y = Marshal.ReadInt32(mouse, 16);
    // Any button pressed, or either wheel; a release goes with a press already told.
    if ((buttons & (0x01 | 0x04 | 0x10 | 0x40 | 0x100 | 0x400 | 0x800)) != 0) Tell("used");
    // A tablet or a remote screen says where the pointer is, even when it did not move.
    bool moved = absolute ? x != lastX || y != lastY : x != 0 || y != 0;
    if (absolute) { lastX = x; lastY = y; }
    // Where the window under the pointer has the keys, a move may have taken them along.
    if (!moved) return;
    Follow();
    Tell(KeysFollowPointer() ? "stirred" : "moved");
  }

  static void HeardKey(IntPtr key) {
    if (Marshal.ReadInt32(key, 12) == unchecked((int)Mark)) return;
    bool released = (Marshal.ReadInt16(key, 2) & 1) != 0;
    bool escape = Marshal.ReadInt16(key, 6) == 0x1B;
    if (released) {
      if (escape) escapeDown = false;
      return;
    }
    // Held down, a key says it is pressed again and again.
    if (escape && !escapeDown) {
      escapeDown = true;
      if (sinceEscape.IsRunning && sinceEscape.ElapsedMilliseconds <= 1000) {
        sinceEscape.Reset();
        Say("person escaped");
        return;
      }
      sinceEscape.Restart();
    }
    Tell("used");
  }

  static readonly Dictionary<string, Stopwatch> told = new Dictionary<string, Stopwatch>();

  // A mouse moves up to a thousand times a second: twenty are enough to say so.
  static void Tell(string what) {
    Stopwatch since;
    if (told.TryGetValue(what, out since) && since.ElapsedMilliseconds < 50) return;
    told[what] = Stopwatch.StartNew();
    Say("person " + what);
  }
}
`;
