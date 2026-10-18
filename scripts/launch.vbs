Option Explicit
Dim shell, files, root, command
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
root = files.GetParentFolderName(files.GetParentFolderName(WScript.ScriptFullName))
command = "powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File """ & root & "\scripts\desktop.ps1"""
shell.Run command, 0, False
