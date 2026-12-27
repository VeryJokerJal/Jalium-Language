#pragma once
// GtkWindowHandle delegates window moves, double-clicks and the system menu
// to the compositor. Paint the title and controls without theme decorations.
static void foreground(GtkDrawingArea* area,GdkRGBA* color){
#if GTK_CHECK_VERSION(4,10,0)
    gtk_widget_get_color(GTK_WIDGET(area),color);
#else
    gtk_style_context_get_color(gtk_widget_get_style_context(GTK_WIDGET(area)),color);
#endif
}
static void installFrame(GtkWindow* window){
    auto handle=gtk_window_handle_new(),row=gtk_box_new(GTK_ORIENTATION_HORIZONTAL,0);
    gtk_window_handle_set_child(GTK_WINDOW_HANDLE(handle),row);
    auto caption=gtk_drawing_area_new();
    gtk_widget_set_hexpand(caption,TRUE);
    gtk_drawing_area_set_draw_func(GTK_DRAWING_AREA(caption),[](GtkDrawingArea* area,cairo_t* cr,int width,int height,void* data){
        auto title=gtk_window_get_title(GTK_WINDOW(data));
        auto context=gtk_widget_get_pango_context(GTK_WIDGET(area));
        if(pango_context_get_round_glyph_positions(context))pango_context_set_round_glyph_positions(context,FALSE);
        auto text=gtk_widget_create_pango_layout(GTK_WIDGET(area),title?title:"Jalium");
        pango_layout_set_width(text,std::max(1,width-24)*PANGO_SCALE);
        pango_layout_set_ellipsize(text,PANGO_ELLIPSIZE_END);
        int h;pango_layout_get_size(text,nullptr,&h);
        GdkRGBA color;
        foreground(area,&color);
        gdk_cairo_set_source_rgba(cr,&color);
        cairo_move_to(cr,12,(height-double(h)/PANGO_SCALE)*.5);
        pango_cairo_show_layout(cr,text);g_object_unref(text);
    },window,nullptr);
    g_signal_connect_swapped(window,"notify::title",G_CALLBACK(gtk_widget_queue_draw),caption);
    gtk_box_append(GTK_BOX(row),caption);
    const char* names[]={"最小化窗口","切换最大化","关闭窗口"};
    for(int i=0;i<3;++i){
        auto button=gtk_button_new(),icon=gtk_drawing_area_new();
        gtk_widget_set_size_request(button,44,36);
        gtk_widget_set_name(button,"jal-caption-action");
        gtk_accessible_update_property(GTK_ACCESSIBLE(button),GTK_ACCESSIBLE_PROPERTY_LABEL,names[i],-1);
        gtk_drawing_area_set_draw_func(GTK_DRAWING_AREA(icon),[](GtkDrawingArea* area,cairo_t* cr,int w,int h,void* data){
            GdkRGBA color;
            foreground(area,&color);
            gdk_cairo_set_source_rgba(cr,&color);cairo_translate(cr,w*.5,h*.5);
            cairo_set_line_width(cr,1.3);
            switch(GPOINTER_TO_INT(data)){
                case 0:cairo_move_to(cr,-5,0);cairo_line_to(cr,5,0);break;
                case 1:cairo_rectangle(cr,-5,-5,10,10);break;
                case 2:cairo_move_to(cr,-5,-5);cairo_line_to(cr,5,5);
                       cairo_move_to(cr,-5,5);cairo_line_to(cr,5,-5);break;
            }
            cairo_stroke(cr);
        },GINT_TO_POINTER(i),nullptr);
        gtk_button_set_child(GTK_BUTTON(button),icon);
        g_signal_connect(button,"clicked",G_CALLBACK(+[](GtkButton* b,void* data){
            auto w=GTK_WINDOW(gtk_widget_get_root(GTK_WIDGET(b)));
            switch(GPOINTER_TO_INT(data)){
                case 0:gtk_window_minimize(w);break;
                case 1:if(gtk_window_is_maximized(w))gtk_window_unmaximize(w);else gtk_window_maximize(w);break;
                case 2:gtk_window_close(w);break;
            }
        }),GINT_TO_POINTER(i));
        gtk_box_append(GTK_BOX(row),button);
    }
    gtk_window_set_titlebar(window,handle);
}
