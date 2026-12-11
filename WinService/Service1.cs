using System;
using System.Diagnostics;
using System.ServiceProcess;

namespace WinService
{
    public partial class Service1 : ServiceBase
    {
        public Service1()
        {
            InitializeComponent();
        }

        protected override void OnStart(string[] args)
        {
            // Si algo truena fuera de un try/catch, el servicio se cae sin dejar rastro en el log;
            // así al menos queda en el Visor de eventos.
            AppDomain.CurrentDomain.UnhandledException += (sender, e) =>
                Log.WriteEventLog("Error no controlado, el servicio se detendrá: " + e.ExceptionObject, EventLogEntryType.Error);

            Log.Info("Servicio iniciado");
            ScheduleService.Start();
        }

        protected override void OnStop()
        {
            ScheduleService.Stop();
            Log.Info("Servicio detenido");
        }
    }
}
