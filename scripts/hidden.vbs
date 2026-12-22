' Run "node scripts\<name>.mjs <args>" with a hidden window (no console flash).
' Used by the reading-reminder scheduled task (remind-tick) and the ccreader:// URL protocol (open-book), see server/scheduler.js.
' The script name must be lowercase letters and dashes; arguments containing " or % are refused
' (WScript.Shell.Run would expand %VARS% and a quote would split one argument into several).
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
If WScript.Arguments.Count = 0 Then WScript.Quit 2
name = WScript.Arguments(0)
Set re = New RegExp
re.Pattern = "^[a-z][a-z-]{0,40}$"
If Not re.Test(name) Then WScript.Quit 2
If Not fso.FileExists(dir & "\" & name & ".mjs") Then WScript.Quit 2
cmd = "node """ & dir & "\" & name & ".mjs"""
For i = 1 To WScript.Arguments.Count - 1
  a = WScript.Arguments(i)
  If InStr(a, """") > 0 Or InStr(a, "%") > 0 Then WScript.Quit 2
  cmd = cmd & " """ & a & """"
Next
CreateObject("WScript.Shell").Run cmd, 0, False
