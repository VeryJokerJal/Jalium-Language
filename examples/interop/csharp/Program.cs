using System;
using System.IO;
using System.Runtime.InteropServices;

static class Program
{
    [DllImport("jal", CallingConvention = CallingConvention.Cdecl)]
    static extern uint jal_add(uint left, uint right);

    [DllImport("jal", CallingConvention = CallingConvention.Cdecl)]
    static extern double jal_scale(double value, double gain);

    [DllImport("jal", CallingConvention = CallingConvention.Cdecl)]
    static extern uint jal_shift([In, Out] byte[] samples, uint count, uint delta);

    [DllImport("jal", CallingConvention = CallingConvention.Cdecl)]
    static extern uint jal_last_status();

    static int Main(string[] args)
    {
        if (args.Length != 1) throw new ArgumentException("Supply the Jalium library path.");
        var library = NativeLibrary.Load(Path.GetFullPath(args[0]));
        NativeLibrary.SetDllImportResolver(typeof(Program).Assembly,
            (name, _, _) => name == "jal" ? library : IntPtr.Zero);

        if (jal_add(uint.MaxValue, 1) != 0 || jal_last_status() != 71) return 1;
        if (jal_scale(3.5, 12.0) != 42.0 || jal_last_status() != 0) return 2;
        byte[] samples = { 10, 11, 12 };
        var sum = jal_shift(samples, (uint)samples.Length, 3);
        if (sum != 42 || jal_last_status() != 0 || samples is not [13, 14, 15]) return 3;
        Console.WriteLine(sum);
        return 0;
    }
}
