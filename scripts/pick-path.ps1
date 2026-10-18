$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class ExplorerFolderPicker
{
    [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
    private class FileOpenDialog { }

    [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFileDialog
    {
        [PreserveSig] int Show(IntPtr owner);
        void SetFileTypes(uint count, IntPtr filters);
        void SetFileTypeIndex(uint index);
        void GetFileTypeIndex(out uint index);
        void Advise(IntPtr events, out uint cookie);
        void Unadvise(uint cookie);
        void SetOptions(uint options);
        void GetOptions(out uint options);
        void SetDefaultFolder(IShellItem folder);
        void SetFolder(IShellItem folder);
        void GetFolder(out IShellItem folder);
        void GetCurrentSelection(out IShellItem item);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
        void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void GetResult(out IShellItem item);
    }

    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem
    {
        void BindToHandler(IntPtr context, ref Guid handler, ref Guid iid, out IntPtr result);
        void GetParent(out IShellItem parent);
        void GetDisplayName(uint kind, out IntPtr name);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    private static extern void SHCreateItemFromParsingName(string name, IntPtr context, ref Guid iid, out IShellItem item);

    public static string Pick(IntPtr owner, string initial)
    {
        IFileDialog dialog = (IFileDialog)new FileOpenDialog();
        IShellItem folder = null;
        IShellItem selected = null;
        IntPtr name = IntPtr.Zero;
        try
        {
            uint options;
            dialog.GetOptions(out options);
            dialog.SetOptions(options | 0x20 | 0x40 | 0x800 | 0x8);
            dialog.SetTitle("Persian Books-OCR - choose workbook folder");
            dialog.SetOkButtonLabel("Select folder");
            if (!String.IsNullOrEmpty(initial))
            {
                Guid iid = typeof(IShellItem).GUID;
                SHCreateItemFromParsingName(initial, IntPtr.Zero, ref iid, out folder);
                dialog.SetFolder(folder);
            }
            int result = dialog.Show(owner);
            if (result == unchecked((int)0x800704C7)) return null;
            Marshal.ThrowExceptionForHR(result);
            dialog.GetResult(out selected);
            selected.GetDisplayName(0x80058000, out name);
            return Marshal.PtrToStringUni(name);
        }
        finally
        {
            if (name != IntPtr.Zero) Marshal.FreeCoTaskMem(name);
            if (selected != null) Marshal.ReleaseComObject(selected);
            if (folder != null) Marshal.ReleaseComObject(folder);
            Marshal.ReleaseComObject(dialog);
        }
    }
}
'@
[System.Windows.Forms.Application]::EnableVisualStyles()
$dialog = $null
$owner = New-Object System.Windows.Forms.Form
$owner.Text = 'Persian Books-OCR'
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.StartPosition = 'CenterScreen'
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.Opacity = 0

try {
    $initial = $env:PERSIAN_OCR_PICKER_PATH
    if ($initial -and [System.IO.File]::Exists($initial)) {
        $initial = [System.IO.Path]::GetDirectoryName($initial)
    }
    if ($initial -and ![System.IO.Directory]::Exists($initial)) {
        throw 'The initial folder does not exist or is not accessible. Correct the address and try again.'
    }
    if ($env:PERSIAN_OCR_PICKER_MODE -eq 'folder') {
        $owner.Show()
        $owner.Activate()
        $selected = [ExplorerFolderPicker]::Pick($owner.Handle, $initial)
        @{ cancelled = ($null -eq $selected); path = $selected } | ConvertTo-Json -Compress
        return
    } elseif ($env:PERSIAN_OCR_PICKER_MODE -eq 'file') {
        $dialog = New-Object System.Windows.Forms.OpenFileDialog
        $dialog.Title = 'Persian Books-OCR - open Excel workbook'
        $dialog.Filter = 'Excel workbooks (*.xlsx)|*.xlsx'
        $dialog.CheckFileExists = $true
        $dialog.Multiselect = $false
        $dialog.RestoreDirectory = $true
        if ($initial) { $dialog.InitialDirectory = $initial }
    } else {
        throw 'Unsupported picker mode.'
    }
    $owner.Show()
    $owner.Activate()
    $result = $dialog.ShowDialog($owner)
    if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
        $selected = $dialog.FileName
        @{ cancelled = $false; path = $selected } | ConvertTo-Json -Compress
    } else {
        @{ cancelled = $true; path = $null } | ConvertTo-Json -Compress
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
} finally {
    if ($dialog) { $dialog.Dispose() }
    $owner.Dispose()
}
