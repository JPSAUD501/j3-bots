# SPDX-License-Identifier: AGPL-3.0-or-later
# A crash is told by the app's own classes it went through (CrashNotes.kt), and
# the server knows them by the names the source gives them (scripts/own-code.ts).
# Of every module of the app: the rules of each are the whole app's.
-keepnames class dev.j3bots.** { *; }
